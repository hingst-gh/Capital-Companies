#!/usr/bin/env bash
# Prepares a Google Cloud project so that GitHub Actions can deploy the game server to it without any stored key. The owner of the project runs it
# once, in Cloud Shell. Running it again does no harm: what is there stays, and the rule about who may deploy is set again.
#
#   bash scripts/cloud/bootstrap.sh --dry-run     only prints the commands
#   bash scripts/cloud/bootstrap.sh               asks for what it needs
#
# It makes no database and no service, and nothing that costs more than cents. docs/cloud-setup.md is the guide.
#
# GitHub is given direct access: the roles are granted to the workflow itself and there is no service account between that it could borrow. Google's
# guide and the README of the sign-in action both recommend that over impersonation. What this follows, read on 2027-01-02:
#   https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines   direct access; numeric ids in the condition
#   https://github.com/google-github-actions/auth                                       "(Preferred) Direct Workload Identity Federation"
#   https://github.com/google-github-actions/auth/blob/main/docs/SECURITY_CONSIDERATIONS.md         why numeric ids
#   https://docs.github.com/en/actions/reference/security/oidc                                      the claims in GitHub's token
#   https://docs.cloud.google.com/run/docs/deploying                                                roles for a deployment
#   https://docs.cloud.google.com/organization-policy/restrict-domains                              domain restricted sharing
# shellcheck disable=SC2016 # the dollar signs in the texts are prices
set -euo pipefail
# shellcheck source-path=SCRIPTDIR source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage() {
  cat <<'TEXT'
Usage: bootstrap.sh [--dry-run] [--project ID] [--region REGION] [--repository OWNER/NAME] [--repository-id NUMBER] [--owner-id NUMBER]
                    [--branch NAME] [--pool NAME] [--provider NAME]
What is left out is asked for. The two numbers: gh api repos/<owner>/<name> --jq '.id,.owner.id'
--branch is the default branch, the only one that may deploy. --pool and --provider are names you make up (4 to 32 of a-z, 0-9 and -).
TEXT
}
PROJECT='' REGION='' REPOSITORY='' REPOSITORY_ID='' OWNER_ID='' BRANCH='' POOL='' PROVIDER=''
while (($#)); do
  case $1 in
    --dry-run) DRY_RUN=true; shift; continue ;;
    -h | --help) usage; exit 0 ;;
  esac
  (($# >= 2)) || { usage >&2; die "$1 needs a value, or is not known"; }
  case $1 in
    --project) PROJECT=$2 ;;
    --region) REGION=$2 ;;
    --repository) REPOSITORY=$2 ;;
    --repository-id) REPOSITORY_ID=$2 ;;
    --owner-id) OWNER_ID=$2 ;;
    --branch) BRANCH=$2 ;;
    --pool) POOL=$2 ;;
    --provider) PROVIDER=$2 ;;
    *) usage >&2; die "Not known: $1" ;;
  esac
  shift 2
done

ask PROJECT 'Project id'
ask REGION 'Region'
ask REPOSITORY 'GitHub repository, as owner/name'
ask REPOSITORY_ID "Number of the repository (the first line of: gh api repos/$REPOSITORY --jq '.id,.owner.id')"
ask OWNER_ID 'Number of its owner (the second line)'
ask BRANCH 'Default branch, the only one that may deploy'
ask POOL 'A name for the identity pool'
ask PROVIDER 'A name for the provider in it'
check "$PROJECT" '[a-z][a-z0-9-]{4,28}[a-z0-9]' 'a project id'
check "$REGION" '[a-z]+-[a-z]+[0-9]+' 'a region'
check "$REPOSITORY" '[A-Za-z0-9-]+/[A-Za-z0-9._-]+' 'a repository'
check "$REPOSITORY_ID" '[0-9]+' 'the number of a repository'
check "$OWNER_ID" '[0-9]+' 'the number of an owner'
check "$BRANCH" '[A-Za-z0-9._/-]+' 'a branch'
check "$POOL" '[a-z0-9-]{4,32}' 'the name of a pool'
check "$PROVIDER" '[a-z0-9-]{4,32}' 'the name of a provider'

# A wrong number would let somebody else's repository in, so GitHub is asked once more. It is public knowledge and needs no sign-in.
if ! $DRY_RUN; then
  say 'Check that the two numbers belong to the repository'
  if found=$(curl -fsS --max-time 20 "https://api.github.com/repos/$REPOSITORY" | jq -r '"\(.id) \(.owner.id)"'); then
    [[ $found == "$REPOSITORY_ID $OWNER_ID" ]] || die "GitHub gives other numbers for $REPOSITORY: $found"
    note 'They do.'
  else
    note 'GitHub did not answer. Compare the numbers yourself before going on.'
    confirm 'Are they right?' || die 'Nothing was done.'
  fi
  PROJECT_NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)') || die 'This project cannot be read. Is the id right, and are you signed in as its owner?'
else
  PROJECT_NUMBER='<project number>'
fi

say 'Switch on the parts of Google Cloud that are used. This is free, and can take some minutes.'
run gcloud services enable --project="$PROJECT" \
  run.googleapis.com artifactregistry.googleapis.com sqladmin.googleapis.com secretmanager.googleapis.com cloudscheduler.googleapis.com \
  iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com cloudresourcemanager.googleapis.com cloudbilling.googleapis.com billingbudgets.googleapis.com

say 'Make the store for the images of the server. The first 0.5 GB a month is free, then $0.10 per GB and month.'
if exists gcloud artifacts repositories describe "$REGISTRY" --project="$PROJECT" --location="$REGION"; then note 'It is there already.'; else
  run gcloud artifacts repositories create "$REGISTRY" --project="$PROJECT" --location="$REGION" --repository-format=docker --description='Images of the game server'
fi

say 'Make the account that the server and its jobs run as. It can do nothing yet.'
RUNTIME="$RUNTIME_ACCOUNT@$PROJECT.iam.gserviceaccount.com"
if exists gcloud iam service-accounts describe "$RUNTIME" --project="$PROJECT"; then note 'It is there already.'; else
  run gcloud iam service-accounts create "$RUNTIME_ACCOUNT" --project="$PROJECT" --display-name='Game server and its jobs'
fi
say 'Let that account connect to databases of this project'
grant gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$RUNTIME" --role=roles/cloudsql.client --condition=None --format=none

say 'Make the pool that identities from GitHub arrive in'
state=''
if ! $DRY_RUN; then state=$(gcloud iam workload-identity-pools describe "$POOL" --project="$PROJECT" --location=global --format='value(state)' 2>/dev/null) || state=''; fi
case $state in
  DELETED) note 'It was deleted less than 30 days ago and is brought back.'; run gcloud iam workload-identity-pools undelete "$POOL" --project="$PROJECT" --location=global ;;
  '') run gcloud iam workload-identity-pools create "$POOL" --project="$PROJECT" --location=global --display-name='GitHub Actions' ;;
  *) note 'It is there already.' ;;
esac

# Every part has to hold, or GitHub's token is worth nothing here:
#   the two numbers    this repository and no other. A fork has a number of its own, and numbers are never used twice, as names can be
#   ref                the default branch. A pull request has refs/pull/<n>/merge
#   environment        the job runs in `production`, so the owner has approved it. A token without the claim fails the condition
#   event_name         `pull_request_target` and `workflow_run` carry the ref of the default branch although somebody outside can set them off
CONDITION="assertion.repository_id == '$REPOSITORY_ID' && assertion.repository_owner_id == '$OWNER_ID' && assertion.ref == 'refs/heads/$BRANCH' && assertion.environment == 'production' && assertion.event_name in ['push', 'workflow_dispatch']"
MAPPING='google.subject=assertion.sub,attribute.repository_id=assertion.repository_id,attribute.repository_owner_id=assertion.repository_owner_id,attribute.ref=assertion.ref,attribute.environment=assertion.environment,attribute.event_name=assertion.event_name'
say "Let in GitHub's tokens, but only those of this repository's default branch, from the approved environment 'production'"
state=''
if ! $DRY_RUN; then state=$(gcloud iam workload-identity-pools providers describe "$PROVIDER" --project="$PROJECT" --location=global --workload-identity-pool="$POOL" --format='value(state)' 2>/dev/null) || state=''; fi
if [[ $state == DELETED ]]; then run gcloud iam workload-identity-pools providers undelete "$PROVIDER" --project="$PROJECT" --location=global --workload-identity-pool="$POOL"; fi
verb=update-oidc
[[ -n $state ]] || verb=create-oidc
run gcloud iam workload-identity-pools providers "$verb" "$PROVIDER" --project="$PROJECT" --location=global --workload-identity-pool="$POOL" \
  --issuer-uri=https://token.actions.githubusercontent.com --attribute-mapping="$MAPPING" --attribute-condition="$CONDITION"

DEPLOYER="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository_id/$REPOSITORY_ID"
say 'Let a deployment put images into that one store'
grant gcloud artifacts repositories add-iam-policy-binding "$REGISTRY" --project="$PROJECT" --location="$REGION" --member="$DEPLOYER" --role=roles/artifactregistry.writer --format=none
say "Let a deployment start the server under the server's account, and under no other"
grant gcloud iam service-accounts add-iam-policy-binding "$RUNTIME" --project="$PROJECT" --member="$DEPLOYER" --role=roles/iam.serviceAccountUser --format=none
say 'Let a deployment see how its service and jobs are doing. Changing them comes with create-test-stack.sh, for each of them alone.'
grant gcloud projects add-iam-policy-binding "$PROJECT" --member="$DEPLOYER" --role=roles/run.viewer --condition=None --format=none

cat <<TEXT

Done$($DRY_RUN && printf ' (dry run: nothing was changed)' || true). Keep these for docs/cloud-setup.md and put them in no file.

In GitHub: Settings > Environments > production > Environment secrets
   GCP_PROJECT_ID                   $PROJECT
   GCP_REGION                       $REGION
   GCP_WORKLOAD_IDENTITY_PROVIDER   projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$POOL/providers/$PROVIDER

In GitHub, last of all: Settings > Secrets and variables > Actions > Variables > Repository variables. This is the switch: without it nothing deploys.
   DEPLOY_REPOSITORY_ID             $REPOSITORY_ID

Next: bash scripts/cloud/create-test-stack.sh --project $PROJECT --region $REGION --pool $POOL --repository-id $REPOSITORY_ID
A new rule can take five minutes to hold everywhere.
TEXT
