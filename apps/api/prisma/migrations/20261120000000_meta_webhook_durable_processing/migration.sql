ALTER TABLE "WebhookEvent" ADD COLUMN "processingAt" TIMESTAMP(3);
CREATE INDEX "WebhookEvent_status_receivedAt_idx" ON "WebhookEvent"("status", "receivedAt");
ALTER TABLE "ChannelAccount" ADD COLUMN "webhookSubscriptionConfirmedAt" TIMESTAMP(3);
