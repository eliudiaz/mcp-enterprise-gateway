# Cloud Run

Replace `PROJECT_ID`, `REGION`, and the public URL, then deploy:

```bash
gcloud run services replace deploy/cloud-run/service.yaml --region REGION
gcloud run services add-iam-policy-binding mcp-enterprise-gateway \
  --region REGION \
  --member="allUsers" \
  --role="roles/run.invoker"
```

Set `PUBLIC_BASE_URL` to the Cloud Run URL so issued tokens carry the correct audience.
The local demo issuer is for evaluation only. Point production traffic at your enterprise IdP and inject JWT verification keys through Secret Manager.
