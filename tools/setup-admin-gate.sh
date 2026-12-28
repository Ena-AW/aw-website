#!/usr/bin/env bash
# One-time setup of the private admin panel (Cloud Run + Identity-Aware Proxy).
# Run it in Google Cloud Shell (shell.cloud.google.com) with Atleable's project
# selected, as someone who owns that project:
#
#   bash setup-admin-gate.sh
#
# It is safe to run again. It changes nothing in Atleable itself: it only adds
# the "aw-admin" pieces listed below, then prints the values for GitHub.
set -euo pipefail

REGION=europe-west1
SERVICE=aw-admin
REPO=Ena-AW/aw-website                      # the GitHub repository allowed to deploy
ALLOWED_DOMAINS="atleanworld.com atlean.ai"  # Google accounts that may open the panel
SA_NAME=aw-admin-deployer
RUN_NAME=aw-admin-runtime                   # the account the panel runs as: no access to anything
POOL=github
PROVIDER=aw-website

PROJECT_ID=$(gcloud config get-value project 2>/dev/null)
[ -n "$PROJECT_ID" ] || { echo "Select Atleable's project first: gcloud config set project <id>"; exit 1; }
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')
if [ "$PROJECT_NUMBER" != "458449481561" ]; then
  echo "Note: this is not Atleable's project (458449481561). The website's Supabase function"
  echo "social-oauth expects https://aw-admin-458449481561.europe-west1.run.app; tell Claude the new address."
fi
SA="$SA_NAME@$PROJECT_ID.iam.gserviceaccount.com"
RUN_SA="$RUN_NAME@$PROJECT_ID.iam.gserviceaccount.com"

echo "== Turning on the Google Cloud services it needs"
gcloud services enable run.googleapis.com iap.googleapis.com artifactregistry.googleapis.com \
  iamcredentials.googleapis.com sts.googleapis.com cloudresourcemanager.googleapis.com

echo "== Image storage (Artifact Registry repository aw-admin)"
gcloud artifacts repositories describe aw-admin --location "$REGION" >/dev/null 2>&1 ||
  gcloud artifacts repositories create aw-admin --repository-format docker --location "$REGION" \
    --description "Website admin panel images"

echo "== Deployer account for GitHub ($SA)"
gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 ||
  gcloud iam service-accounts create "$SA_NAME" --display-name "Website admin deploys (GitHub)"

echo "== The panel's own account ($RUN_SA)"
# The panel only serves pages. It must not run as the project's default account:
# that one is Atleable's and can read its passwords.
gcloud iam service-accounts describe "$RUN_SA" >/dev/null 2>&1 ||
  gcloud iam service-accounts create "$RUN_NAME" --display-name "Website admin panel (no access to anything)"

echo "== Keyless sign-in from GitHub Actions (only $REPO)"
gcloud iam workload-identity-pools describe "$POOL" --location global >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools create "$POOL" --location global --display-name "GitHub Actions"
gcloud iam workload-identity-pools providers describe "$PROVIDER" --location global --workload-identity-pool "$POOL" >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" --location global --workload-identity-pool "$POOL" \
    --display-name "aw-website" --issuer-uri "https://token.actions.githubusercontent.com" \
    --attribute-mapping "google.subject=assertion.sub,attribute.repository=assertion.repository" \
    --attribute-condition "assertion.repository == '$REPO'"
gcloud iam service-accounts add-iam-policy-binding "$SA" --role roles/iam.workloadIdentityUser \
  --member "principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository/$REPO" >/dev/null

echo "== A placeholder service, so the gate can be set up before the first deploy"
gcloud run services describe "$SERVICE" --region "$REGION" >/dev/null 2>&1 ||
  gcloud run deploy "$SERVICE" --region "$REGION" --image us-docker.pkg.dev/cloudrun/container/hello \
    --service-account "$RUN_SA" --no-allow-unauthenticated --iap --max-instances 2 --quiet

echo "== What GitHub may do: deploy this panel, nothing else in the project"
# Never give these on the whole project: Atleable runs there too.
gcloud run services add-iam-policy-binding "$SERVICE" --region "$REGION" \
  --member "serviceAccount:$SA" --role roles/run.admin >/dev/null
gcloud artifacts repositories add-iam-policy-binding aw-admin --location "$REGION" \
  --member "serviceAccount:$SA" --role roles/artifactregistry.writer >/dev/null
gcloud iam service-accounts add-iam-policy-binding "$RUN_SA" \
  --member "serviceAccount:$SA" --role roles/iam.serviceAccountUser >/dev/null

echo "== Identity-Aware Proxy: let IAP call the service, and let Atlean accounts through"
gcloud beta services identity create --service iap.googleapis.com >/dev/null 2>&1 || true
gcloud run services add-iam-policy-binding "$SERVICE" --region "$REGION" \
  --member "serviceAccount:service-$PROJECT_NUMBER@gcp-sa-iap.iam.gserviceaccount.com" --role roles/run.invoker >/dev/null
for d in $ALLOWED_DOMAINS; do
  gcloud iap web add-iam-policy-binding --resource-type cloud-run --service "$SERVICE" --region "$REGION" \
    --member "domain:$d" --role roles/iap.httpsResourceAccessor >/dev/null ||
    echo "   Could not add domain:$d (is it part of this Google Workspace?). Add people one by one instead:
   gcloud iap web add-iam-policy-binding --resource-type cloud-run --service $SERVICE --region $REGION --member user:NAME@$d --role roles/iap.httpsResourceAccessor"
done

URL="https://$SERVICE-$PROJECT_NUMBER.$REGION.run.app"   # the service's fixed address
cat <<DONE

Done. Add these in GitHub: Settings > Secrets and variables > Actions > Variables
  GCP_PROJECT_ID                  $PROJECT_ID
  GCP_WORKLOAD_IDENTITY_PROVIDER  projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$POOL/providers/$PROVIDER
  GCP_SERVICE_ACCOUNT             $SA

And in Supabase: Authentication > URL Configuration > Redirect URLs, add
  $URL/admin/

When the panel works at $URL/admin/ , add the variable
  ADMIN_URL                       $URL/admin/
so atleanworld.com/admin/ sends people there.
DONE
