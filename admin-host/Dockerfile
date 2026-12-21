# The admin panel's private host on Google Cloud Run. build.py copies this file
# and nginx.conf into _admin/, next to the panel's files in _admin/site/.
# Identity-Aware Proxy (IAP) sits in front of the service: Google lets only
# signed-in Atlean accounts through, so nobody else ever receives these files.
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY site/ /usr/share/nginx/html/
