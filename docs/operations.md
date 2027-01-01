# Operations

## Consoles

This repo is public, so the links here carry no account or subscription IDs.

| Console | What is there |
| --- | --- |
| [GitHub Actions](https://github.com/devpartners/chooser/actions/workflows/ci.yml) | Every test run and deploy |
| [`/api/readyz`](https://chooser.famantics.com/api/readyz) | Is it up, can it reach storage, and which commit is live |
| [Azure portal](https://portal.azure.com/#browse/resourcegroups) | Resource group `rg-famantics-chooser-prod` in EffAz-Run: the site, its settings, storage and the budget |
| [Cloudflare DNS](https://dash.cloudflare.com/?to=/:account/famantics.com/dns/records) | The `chooser` record |

## Release

Push to `main`. The deploy job runs `scripts/deploy-azure.sh`, which fails if
the live site isn't serving the new commit within about five minutes.

To deploy without a change, run the workflow by hand:
`gh workflow run ci.yml --ref main`.

To deploy from your own computer instead, commit first so the live site reports
a real commit:

```sh
az login
./scripts/deploy-azure.sh --subscription EffAz-Run
```

## Undo a release

```sh
git revert <commit>
git push
```

If that's too slow, open the last good run in GitHub Actions and re-run its
deploy job. It publishes that run's commit. The next push to `main` replaces it.

## First-time setup

Already done. This is here in case it has to be done again.

1. **Azure resources.** Add `--dry-run` first to see what would change.

   ```sh
   ./scripts/provision-azure.sh --subscription EffAz-Run --open
   ```

2. **Web address.** The record stays DNS-only (`"proxied": false`), so that Azure
   can issue and renew the certificate.

   ```sh
   APP=(--subscription EffAz-Run -g rg-famantics-chooser-prod -n stapp-famantics-chooser-prod)
   HOST="$(az staticwebapp show "${APP[@]}" --query defaultHostname -o tsv)"
   cf dns records create --zone famantics.com --body \
     "{\"type\":\"CNAME\",\"name\":\"chooser.famantics.com\",\"content\":\"$HOST\",\"proxied\":false,\"ttl\":1}"
   az staticwebapp hostname set "${APP[@]}" --hostname chooser.famantics.com
   ```

3. **GitHub's sign-in to Azure.** An app registration,
   `famantics-chooser-github-deploy`, that only this repo's `production`
   environment can use. It has Contributor on the static web app and nothing
   else. Keep the braces in `${PREFIX}`: without them zsh changes the text, and
   sign-in fails with "no matching federated identity record".

   ```sh
   APP_ID="$(az ad app create --display-name famantics-chooser-github-deploy --query appId -o tsv)"
   az ad sp create --id "$APP_ID"
   PREFIX="$(gh api repos/devpartners/chooser/actions/oidc/customization/sub --jq .sub_claim_prefix)"
   az ad app federated-credential create --id "$APP_ID" --parameters "{
     \"name\": \"github-production\",
     \"issuer\": \"https://token.actions.githubusercontent.com\",
     \"subject\": \"${PREFIX}:environment:production\",
     \"audiences\": [\"api://AzureADTokenExchange\"]}"
   az role assignment create --subscription EffAz-Run --assignee "$APP_ID" --role Contributor \
     --scope "$(az staticwebapp show "${APP[@]}" --query id -o tsv)"
   ```

4. **GitHub environment.** `production`, open to the `main` branch only, with the
   secrets `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and `AZURE_SUBSCRIPTION_ID`. They
   aren't passwords. They're secrets so that public logs don't show them.
   `SAMPLE_PHOTO_BILLY` is optional: see [Billy's photo](#billys-photo).

## Billy's photo

The practice board on the home page shows a photo beside Billy. It isn't in the
repo, where it would stay in the history for good. It's the `production`
environment secret `SAMPLE_PHOTO_BILLY`, which `scripts/build-dist.sh` adds on
deploy. Real battles never show it, even with a Billy in them.

To take it down, delete the secret and deploy again:

```sh
gh secret delete SAMPLE_PHOTO_BILLY --env production --repo devpartners/chooser
gh workflow run ci.yml --repo devpartners/chooser --ref main
```

To change it, set the secret to a square JPEG of about 200 pixels, in base64 on
one line, and deploy again. Remove the photo's metadata first, since it can hold
a location. A deploy from someone's own computer has no photo unless
`SAMPLE_PHOTO_BILLY` is set there.
