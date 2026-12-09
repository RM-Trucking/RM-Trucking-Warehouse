#!/bin/bash

# Deployment script adapted to this repo layout
# Places built server code in dist/server and frontend build in dist/frontend

SERVER_DIR="server"
FRONTEND_DIR="frontend"
REMOTE_USER="manzar"
REMOTE_HOST="192.168.180.2"
REMOTE_BASE="/home/warehouse-app-production/application"

if [[ -z "${RM_DEPLOY_PASS}" ]]; then
  echo "Env variable - RM_DEPLOY_PASS not defined exiting...."
  exit 1
else
  password="${RM_DEPLOY_PASS}"
fi

rm -rf dist
rm -f dist.jar

# Build backend
echo "Building backend in $SERVER_DIR..."
cd "$SERVER_DIR" || { echo "$SERVER_DIR not found"; exit 1; }
npx tsc && node copy-folders.js
cd ..

mkdir -p dist/server
if [ -d "$SERVER_DIR/dist" ]; then
  cp -r "$SERVER_DIR/dist/"* dist/server/ || true
fi

# Build frontend
# echo "Building frontend in $FRONTEND_DIR..."
# cd "$FRONTEND_DIR" || { echo "$FRONTEND_DIR not found"; exit 1; }
# npm run build
# cd ..

mkdir -p dist/frontend
if [ -d "$FRONTEND_DIR/dist" ]; then
  cp -r "$FRONTEND_DIR/dist/"* dist/frontend/ || true
fi

# Create odbc and env files in dist/server (adjust secrets as needed)
cat > dist/server/odbc.ini <<'ODBC'
[rmx]
Description = RMTDEVEL Local
Driver = IBM i Access ODBC Driver
System = rmtrucking.RMTRUCKING.COM
UserID = manzar
Password = Ed/1fgiz
Naming = 0
DefaultLibraries = ,RANDM_PROD
Database = RMTDEVEL
ODBC

cat > dist/server/.env <<'ENVFILE'
DB2_CONNECTION_STRING=Driver={IBM i Access ODBC Driver};System=192.168.180.2;UserID=manzar;Password=Ed/1fgiz;NAM=1;CCSID=1208;IgnoreWarnings=1;XDYNAMIC=0;
DB2_LIBRARY=RANDM_PROD
ENVIRONMENT=prod
PORT=7501
JWT_EXPIRY=36000s
CORS_ALLOWED_ORIGINS=http://localhost:4001,http://localhost:4000,http://192.168.180.2:7501
RESET_OTP_SECRET=your-otp-secret-key
PRO_DETAIL_PATH=/home/FTP/PRODETAIL
FREIGHT_IMAGE_PATH=/home/warehouse-app-production/uploads/freight-images
BAD_FREIGHT_IMAGE_PATH=/home/warehouse-app-production/uploads/bad-freight-images
WAREHOUSE_IMAGE_PATH=/home/warehouse-app-production/uploads/warehouse-images
WAREHOUSE_DOC_PATH=/home/warehouse-app-production/uploads/warehouse-docs
TEMP_RECEIPT_OUTPUT=/home/warehouse-app-production/uploads/temp-receipt-output
PICKUP_EDI_OUTPUT=/home/FTP/PICKUPDATA/REQUEST
PICKUP_EDI_RESPONSE =/home/FTP/PICKUPDATA/RESPONSE
RECEIPT_EDI_OUTPUT=/home/FTP/RECEIPT/REQUEST/EDI
RECEIPT_PDF_OUTPUT=/home/FTP/RECEIPT/REQUEST/PDF
RECEIPT_INVOICE_RESPONSE=/home/FTP/RECEIPT/RESPONSE
SHIPMENT_IMAGE_PATH=/home/warehouse-app-production/uploads/shipment-images
ENVFILE

# Remove existing zip on remote
sshpass -p "$password" ssh "$REMOTE_USER"@"$REMOTE_HOST" "cd $REMOTE_BASE || exit 0; rm -f dist.jar" || true

# Compress
if command -v jar >/dev/null 2>&1; then
  jar -cvf dist.jar dist
else
  if command -v zip >/dev/null 2>&1; then
    zip -r dist.jar dist
  else
    echo "Neither jar nor zip found — cannot compress. Exiting."
    exit 1
  fi
fi

echo "Dist Compressed...."

# Push to remote
sshpass -p "$password" scp dist.jar "$REMOTE_USER"@"$REMOTE_HOST":"$REMOTE_BASE" || { echo "scp failed"; exit 1; }

echo "Files pushed..."

# Pre-deploy cleanup on remote
sshpass -p "$password" ssh "$REMOTE_USER"@"$REMOTE_HOST" << EOF
export PATH=/QOpenSys/pkgs/bin:\$PATH
cd $REMOTE_BASE || exit 0
  cd dist/server || exit 0
  npx pm2 delete "New-Warehouse-Prod" || true
cd $REMOTE_BASE
rm -rf dist || true
EOF

echo "Clean up on server done....."

# Unpack on remote
sshpass -p "$password" ssh "$REMOTE_USER"@"$REMOTE_HOST" << EOF
export PATH=/QOpenSys/pkgs/bin:\$PATH
cd $REMOTE_BASE
unzip -o dist.jar
EOF

echo "Dist Un-Compressed on Server...."

# Install and start
sshpass -p "$password" ssh "$REMOTE_USER"@"$REMOTE_HOST" << EOF
export PATH=/QOpenSys/pkgs/bin:\$PATH
cd $REMOTE_BASE/dist/server
npm ci --omit=dev
export NODE_ENV=production
npx pm2 start index.js --name "New-Warehouse-Prod"
npx pm2 save
EOF

echo "Server started..."
