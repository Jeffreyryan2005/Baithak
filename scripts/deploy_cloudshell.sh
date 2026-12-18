#!/usr/bin/env bash
set -euo pipefail

STACK_NAME="baithak-winter-hacks"
REGION="${DEPLOY_REGION:-ap-southeast-2}"

echo "==> [0/4] Checking runtimes in CloudShell..."
# Ensure Node >= 20 for Next.js 16 static build
NODE_MAJOR=$(node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/' || echo "0")
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "Installing Node 22 locally in /tmp/node22 for frontend build..."
  curl -fsSL https://nodejs.org/dist/v22.14.0/node-v22.14.0-linux-x64.tar.xz -o /tmp/node22.tar.xz
  mkdir -p /tmp/node22
  tar -xJf /tmp/node22.tar.xz -C /tmp/node22 --strip-components=1
  export PATH="/tmp/node22/bin:$PATH"
fi

# Ensure template Python runtime matches CloudShell python3 if python3.12 is unavailable
PY_VER=$(python3 -c 'import sys; print(f"python{sys.version_info.major}.{sys.version_info.minor}")')
if ! command -v python3.12 >/dev/null 2>&1; then
  echo "CloudShell default Python is $PY_VER; updating infra/template.yaml runtime to $PY_VER..."
  sed -i "s/Runtime: python3.12/Runtime: $PY_VER/" infra/template.yaml
fi

echo "==> [1/4] Building AWS SAM backend in $REGION..."
sam build --template-file infra/template.yaml

echo "==> [2/4] Deploying Step Functions, Lambda, API Gateway, DynamoDB, SNS, CloudWatch, S3 & CloudFront..."
EXTRA_PARAMS=""
if [ -n "${ALERT_EMAIL:-}" ]; then
  EXTRA_PARAMS="--parameter-overrides CaptainAlertEmail=${ALERT_EMAIL}"
fi

sam deploy \
  --stack-name "$STACK_NAME" \
  --region "$REGION" \
  --resolve-s3 \
  --capabilities CAPABILITY_IAM \
  --no-confirm-changeset \
  --no-fail-on-empty-changeset \
  $EXTRA_PARAMS

API_URL=$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" --query "Stacks[0].Outputs[?OutputKey=='ApiBaseUrl'].OutputValue" --output text)
FRONTEND_BUCKET=$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" --query "Stacks[0].Outputs[?OutputKey=='FrontendBucketName'].OutputValue" --output text)
CF_URL=$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" --query "Stacks[0].Outputs[?OutputKey=='CloudFrontUrl'].OutputValue" --output text)
SFN_ARN=$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" --query "Stacks[0].Outputs[?OutputKey=='StateMachineArn'].OutputValue" --output text)
CW_DASH=$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" --query "Stacks[0].Outputs[?OutputKey=='CloudWatchDashboard'].OutputValue" --output text)

echo "==> [3/4] Building static Next.js frontend with NEXT_PUBLIC_API_URL=$API_URL..."
pushd frontend >/dev/null
npm ci
NEXT_PUBLIC_API_URL="$API_URL" npm run build
aws s3 sync out/ "s3://${FRONTEND_BUCKET}/" --delete --region "$REGION"
popd >/dev/null

# Invalidate CloudFront cache if distribution exists
DIST_ID=$(aws cloudfront list-distributions --query "DistributionList.Items[?DomainName=='${CF_URL#https://}'].Id" --output text 2>/dev/null || true)
if [ -n "$DIST_ID" ] && [ "$DIST_ID" != "None" ]; then
  aws cloudfront create-invalidation --distribution-id "$DIST_ID" --paths "/*" >/dev/null || true
fi

echo "==> [4/4] Deployment Complete!"
echo "Live Frontend URL   : $CF_URL"
echo "API Gateway URL     : $API_URL"
echo "Step Functions ARN  : $SFN_ARN"
echo "CloudWatch Dashboard: $CW_DASH"
