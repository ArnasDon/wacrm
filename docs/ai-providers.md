# AI provider connections

The Agents Setup page supports OpenAI, Anthropic, OpenRouter, Amazon Bedrock,
Azure AI, and custom OpenAI-compatible chat APIs. There is one shared chat
provider configuration per workspace, not a separate key for every teammate
or a set of independently running autonomous agents.

## Database deployment

Apply the existing migrations, then
supabase/migrations/070_ai_cloud_providers.sql to the existing CRM database
before saving these new providers. It updates both configuration and usage-log
provider constraints and requires endpoints for Azure, Bedrock, and compatible
providers. It does not create a new Supabase project or require new columns.

The cloud-provider migration was previously numbered 061, which conflicts with
the upstream leave-account migration. Its release number is now 070. If an
earlier 061 migration was already applied, inspect the production migration
history and actual schema before deploying; do not delete or rewrite history
to resolve the collision.

Deploy the updated application after applying the migration. Automated tests
use mocked providers/database clients and do not require cloud credentials.
The SQL source is tested, but this migration has not been executed against a
real database in this checkout.

## Fields

| Provider | Credential | Endpoint / region | Model |
| --- | --- | --- | --- |
| OpenRouter | OpenRouter API key | Fixed OpenRouter endpoint | OpenRouter model ID |
| Amazon Bedrock | Bedrock API key | AWS region, for example us-east-1 | Converse-compatible model ID or inference-profile ID/ARN |
| Azure AI | Azure resource API key | Resource URL or /openai/v1 endpoint | Deployed model name |
| OpenAI-compatible | Provider API key | Provider base URL | Provider model ID |

Bedrock uses the native Converse API with a Bearer API key. This form does not
accept AWS IAM access-key/secret-key pairs, implement SigV4, or refresh IAM
session credentials. Model access and the key's permissions must be configured
in the selected AWS region. Use the generic compatible option for an existing
OpenAI-compatible gateway if that is how your organization connects to models.

Azure uses the public-cloud v1 Chat Completions API. It accepts resource hosts
under openai.azure.com, services.ai.azure.com, or cognitiveservices.azure.com.
Legacy deployment URLs containing api-version are intentionally rejected.
This form does not obtain/refresh Microsoft Entra tokens or use managed identity.

## Configure now, enable later

1. An owner/admin selects the provider and enters the key and required fields.
2. Test key validates the connection without saving; this makes a small model call.
3. Keep Enable assistant off and save. First saves and changed credentials/models
   are validated with a small model call before being encrypted and persisted.
4. Turn on Enable assistant when ready. Auto-reply has its own separate switch.

Changing providers or resource endpoints requires entering a fresh key. A saved
key is never forwarded to a different endpoint/provider. Same-endpoint changes
can reuse the saved encrypted key; GET returns only has-key flags, not secrets.
Cloud adapters reject unsafe hosts, check endpoint deliverability, enforce
timeouts, and never follow redirects while carrying authorization headers.

Playground, drafts, and auto-replies all use the same generation dispatcher.
Chat provider selection does not change the optional OpenAI embeddings service.
To avoid direct OpenAI calls completely, leave the embeddings key unset (or
remove a previously saved one); knowledge retrieval then uses lexical search.

## Verification and limitations

Run the AI tests with:

~~~powershell
node node_modules/vitest/vitest.mjs run src/lib/ai src/app/api/ai
~~~

The tests exercise requests, responses, error handling, credential reuse, and
database migration constraints using fixtures. They do not prove live model
availability, account billing/permissions, database migrations, or WhatsApp
delivery. After deployment, test with your own provider key and a test contact.

## Provider documentation used

- Amazon Bedrock API-key authentication: https://docs.aws.amazon.com/bedrock/latest/userguide/api-keys-use.html
- Azure OpenAI v1: https://learn.microsoft.com/en-us/azure/ai-foundry/openai/api-version-lifecycle
- OpenRouter API: https://openrouter.ai/docs/api/reference/overview
