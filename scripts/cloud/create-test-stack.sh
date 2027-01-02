#!/usr/bin/env bash
# Makes the pieces the game server needs to be tested: a budget alert, the database, the secrets, an empty service with its jobs, and the schedule.
# The owner of the project runs it in Cloud Shell, after bootstrap.sh. It says what each piece costs and asks before making it. Running it again does
# no harm: what is there stays as it is. It does not deploy the server. Until the first deployment the service shows Google's sample page.
#
#   bash scripts/cloud/create-test-stack.sh --dry-run     only prints the commands
#
# The database has a public address, but nobody can connect to it: no network is allowed in, and it refuses everything that does not come through
# Google's connector, which asks for an account with the role Cloud SQL Client and encrypts. Cloud Run has the connector built in. With a private
# address only, that built-in connector does not work: it takes a network of one's own with Direct VPC egress, where a starting instance can
# wait a minute or more for its first connection, and ours start often, since none is kept warm.
#
# What this follows, read on 2027-01-02:
#   https://docs.cloud.google.com/sql/docs/postgres/connect-run                      the connector, public and private addresses
#   https://docs.cloud.google.com/run/docs/configuring/vpc-direct-vpc                the delay at the start
#   https://docs.cloud.google.com/run/docs/authenticating/public                     a service open to everybody, also under domain restricted sharing
#   https://docs.cloud.google.com/run/docs/execute/jobs-on-schedule                  the schedule
#   https://docs.cloud.google.com/billing/docs/how-to/budgets                        budgets and trial credit
#   https://cloud.google.com/sql/pricing and the pricing pages of Cloud Run, Secret Manager and Cloud Scheduler: list prices in US dollars, Iowa
# shellcheck disable=SC2016 # the dollar signs in the texts are prices
set -euo pipefail
# shellcheck source-path=SCRIPTDIR source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage() {
  cat <<'TEXT'
Usage: create-test-stack.sh [--dry-run] [--project ID] [--region REGION] [--pool NAME] [--repository-id NUMBER]
What is left out is asked for. Give the same values as to bootstrap.sh, which prints this command at its end.
TEXT
}
PROJECT='' REGION='' POOL='' REPOSITORY_ID=''
while (($#)); do
  case $1 in
    --dry-run) DRY_RUN=true; shift; continue ;;
    -h | --help) usage; exit 0 ;;
  esac
  (($# >= 2)) || { usage >&2; die "$1 needs a value, or is not known"; }
  case $1 in
    --project) PROJECT=$2 ;;
    --region) REGION=$2 ;;
    --pool) POOL=$2 ;;
    --repository-id) REPOSITORY_ID=$2 ;;
    *) usage >&2; die "Not known: $1" ;;
  esac
  shift 2
done
ask PROJECT 'Project id'
ask REGION 'Region'
ask POOL 'Name of the identity pool'
ask REPOSITORY_ID 'Number of the GitHub repository'
check "$PROJECT" '[a-z][a-z0-9-]{4,28}[a-z0-9]' 'a project id'
check "$REGION" '[a-z]+-[a-z]+[0-9]+' 'a region'
check "$POOL" '[a-z0-9-]{4,32}' 'the name of a pool'
check "$REPOSITORY_ID" '[0-9]+' 'the number of a repository'

RUNTIME="$RUNTIME_ACCOUNT@$PROJECT.iam.gserviceaccount.com"
SCHEDULER="$SCHEDULER_ACCOUNT@$PROJECT.iam.gserviceaccount.com"
if $DRY_RUN; then PROJECT_NUMBER='<project number>'; else
  PROJECT_NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)') || die 'This project cannot be read. Is the id right, and are you signed in as its owner?'
  exists gcloud iam service-accounts describe "$RUNTIME" --project="$PROJECT" || die 'The account of the server is missing. Run bootstrap.sh first.'
fi
DEPLOYER="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository_id/$REPOSITORY_ID"

# ---------------------------------------------------------------------------------------------------------------------------------------------------
say 'Budget alert: an email when this project has used 50, 90 and 100 percent of 30 (in the currency of the billing account) in a month. Free.'
note 'It only warns and stops nothing. It counts use before credits, or the trial credit would hide all of it.'
budget_by_hand() {
  note 'Make it by hand: console.cloud.google.com > Billing > Budgets & alerts > Create budget. Name it "Game test", pick this project only, monthly,'
  note 'under Savings take away every tick, amount 30, thresholds 50, 90 and 100 percent, emails to billing administrators.'
}
if confirm 'Make the budget alert?'; then
  billing='<billing account>'
  if ! $DRY_RUN; then billing=$(gcloud billing projects describe "$PROJECT" --format='value(billingAccountName)') || billing=''; fi
  billing=${billing#billingAccounts/}
  if [[ -z $billing ]]; then note 'The billing account of this project cannot be read.'; budget_by_hand; else
    there=''
    if ! $DRY_RUN; then there=$(gcloud billing budgets list --billing-account="$billing" --billing-project="$PROJECT" --filter='displayName="Game test"' --format='value(name)') || there=''; fi
    if [[ -n $there ]]; then note 'It is there already.'; else
      run gcloud billing budgets create --billing-account="$billing" --billing-project="$PROJECT" --display-name='Game test' --budget-amount=30 --calendar-period=month \
        --filter-projects="projects/$PROJECT" --credit-types-treatment=exclude-all-credits --threshold-rule=percent=0.5 --threshold-rule=percent=0.9 --threshold-rule=percent=1.0 ||
        { note 'That did not work.'; budget_by_hand; }
    fi
  fi
else budget_by_hand; fi

# ---------------------------------------------------------------------------------------------------------------------------------------------------
say 'Database: PostgreSQL 16, smallest shared size (0.6 GB of memory), 10 GB, daily backups of which seven are kept'
note 'List price: $0.0105 an hour ($7.67 a month) + 10 GB at $0.17 ($1.70) + backups at $0.08 per GB and month = about $10 a month, day and night.'
note 'While it is stopped, its address costs $0.01 an hour. It is an ordinary instance, not the "Cloud SQL free trial instance". Takes about ten minutes.'
if exists gcloud sql instances describe "$SQL_INSTANCE" --project="$PROJECT"; then note 'It is there already.'; else
  confirm 'Make the database server?' || die 'The rest needs the database.'
  run gcloud sql instances create "$SQL_INSTANCE" --project="$PROJECT" --region="$REGION" --database-version=POSTGRES_16 --edition=enterprise --tier=db-f1-micro \
    --availability-type=zonal --storage-type=SSD --storage-size=10 --storage-auto-increase --storage-auto-increase-limit=20 \
    --backup-start-time=08:00 --retained-backups-count=7 --deletion-protection \
    --assign-ip --connector-enforcement=REQUIRED --ssl-mode=ENCRYPTED_ONLY --server-ca-mode=GOOGLE_MANAGED_INTERNAL_CA
fi
say 'The database in it. Free.'
if exists gcloud sql databases describe "$SQL_DATABASE" --instance="$SQL_INSTANCE" --project="$PROJECT"; then note 'It is there already.'; else
  confirm 'Make the database?' || die 'The rest needs the database.'
  run gcloud sql databases create "$SQL_DATABASE" --instance="$SQL_INSTANCE" --project="$PROJECT"
fi

# ---------------------------------------------------------------------------------------------------------------------------------------------------
has_version() { # <secret>
  local found
  if $DRY_RUN; then return 1; fi
  found=$(gcloud secrets versions list "$1" --project="$PROJECT" --filter=state=ENABLED --limit=1 --format='value(name)') || die "The secret $1 cannot be read."
  [[ -n $found ]]
}
# Puts what comes in on stdin into a secret. It is never an argument of a command, so it is in no list of processes and no log.
store() { # <secret>
  show gcloud secrets versions add "$1" --project="$PROJECT" --data-file=-
  if $DRY_RUN; then cat >/dev/null; else gcloud secrets versions add "$1" --project="$PROJECT" --data-file=- --format=none; fi
}
say 'Seven secrets, which only the account of the server may read: the address of the database with its password, the key for signing in, the key'
note 'of the email service, the secret of the Google sign-in, the list of who may sign in, the number the map of the world is made from'
note 'and the number behind its dice.'
note 'List price: six versions are free, then $0.06 each a month. So $0. Each change of a secret adds a version, and the old one counts until you destroy it.'
confirm 'Make the secrets?' || die 'The rest needs the secrets.'
for secret in database-url auth-secret email-api-key google-client-secret allowed-emails world-seed world-dice; do
  if exists gcloud secrets describe "$secret" --project="$PROJECT"; then note "$secret is there already."; else
    run gcloud secrets create "$secret" --project="$PROJECT" --replication-policy=automatic
  fi
  grant gcloud secrets add-iam-policy-binding "$secret" --project="$PROJECT" --member="serviceAccount:$RUNTIME" --role=roles/secretmanager.secretAccessor --format=none
done

say 'The user of the database. Its password is made up here, goes straight into the secret database-url and is not shown.'
if has_version database-url; then note 'It is there already.'; else
  password=$(openssl rand -hex 24)
  verb=(create "$SQL_USER")
  if ! $DRY_RUN; then
    users=$(gcloud sql users list --instance="$SQL_INSTANCE" --project="$PROJECT" --format='value(name)')
    if grep -qx "$SQL_USER" <<<"$users"; then verb=(set-password "$SQL_USER"); fi
  fi
  show gcloud sql users "${verb[@]}" --instance="$SQL_INSTANCE" --project="$PROJECT" '--flags-file=<the password>'
  # gcloud writes the arguments of each command to a log file in the home folder, so that is switched off for this one.
  $DRY_RUN || CLOUDSDK_CORE_DISABLE_FILE_LOGGING=true gcloud sql users "${verb[@]}" --instance="$SQL_INSTANCE" --project="$PROJECT" --flags-file=<(printf -- '--password: "%s"\n' "$password")
  printf 'postgres://%s:%s@/%s?host=/cloudsql/%s:%s:%s' "$SQL_USER" "$password" "$SQL_DATABASE" "$PROJECT" "$REGION" "$SQL_INSTANCE" | store database-url
  unset password
fi
say 'The key for signing in, made up here and not shown'
if has_version auth-secret; then note 'It is there already.'; else openssl rand -base64 32 | tr -d '\n' | store auth-secret; fi
say 'The number the map of the world is made from. For now it holds the word unset, and you put your own in (docs/cloud-setup.md).'
if has_version world-seed; then note 'It is there already.'; else printf unset | store world-seed; fi
say 'The number behind the dice of the world, made up here and not shown: what players find in the ground. Nobody needs to know it.'
if has_version world-dice; then note 'It is there already.'; else
  # Four random bytes, but not 0, as the game wants it. printf is part of the shell, so the number is on no command line.
  number=0
  while ((number == 0)); do
    number=$(openssl rand -hex 4)
    number=$((16#$number))
  done
  printf %s "$number" | store world-dice
  unset number
fi

# ---------------------------------------------------------------------------------------------------------------------------------------------------
say "The empty service '$SERVICE' and the empty jobs '$TICK_JOB' and '$MIGRATE_JOB', with Google's sample images"
note 'List price: nothing while nobody uses them. Each month 180,000 CPU seconds of the service and 240,000 of the jobs are free. The weekly job waits'
note 'about ten minutes four times a day, some 75,000 seconds a month. Above that, a CPU second costs $0.000024 and $0.000018.'
note 'The web address of the service is open to everybody: players have no Google account of this project, and the server does its own sign-in.'
confirm 'Make the service and the jobs?' || die 'The first deployment needs them.'
if exists gcloud run services describe "$SERVICE" --project="$PROJECT" --region="$REGION"; then note "$SERVICE is there already."; else
  # Not `--allow-unauthenticated`: that grants a role to everybody, which domain restricted sharing forbids. Google recommends this way.
  run gcloud run deploy "$SERVICE" --project="$PROJECT" --region="$REGION" --image=us-docker.pkg.dev/cloudrun/container/hello:latest --service-account="$RUNTIME" \
    --min-instances=0 --max-instances=1 --no-invoker-iam-check --quiet
fi
for job in "$TICK_JOB" "$MIGRATE_JOB"; do
  if exists gcloud run jobs describe "$job" --project="$PROJECT" --region="$REGION"; then note "$job is there already."; else
    run gcloud run jobs create "$job" --project="$PROJECT" --region="$REGION" --image=us-docker.pkg.dev/cloudrun/container/job:latest --service-account="$RUNTIME" --quiet
  fi
done
say 'Let a deployment from GitHub change these three, and nothing else in Cloud Run'
grant gcloud run services add-iam-policy-binding "$SERVICE" --project="$PROJECT" --region="$REGION" --member="$DEPLOYER" --role=roles/run.developer --format=none
for job in "$TICK_JOB" "$MIGRATE_JOB"; do
  grant gcloud run jobs add-iam-policy-binding "$job" --project="$PROJECT" --region="$REGION" --member="$DEPLOYER" --role=roles/run.developer --format=none
done

# ---------------------------------------------------------------------------------------------------------------------------------------------------
say "The schedule that starts '$TICK_JOB' ten minutes before each week ends (05:50, 11:50, 17:50 and 23:50 UTC)"
note 'List price: three schedules are free, then $0.10 each a month. So $0. It is made paused. Switch it on once the world exists (docs/cloud-setup.md).'
if exists gcloud scheduler jobs describe "$TICK_JOB" --project="$PROJECT" --location="$REGION"; then note 'It is there already.'; else
  confirm 'Make the schedule?' || die 'All but the schedule is there.'
  if ! exists gcloud iam service-accounts describe "$SCHEDULER" --project="$PROJECT"; then
    run gcloud iam service-accounts create "$SCHEDULER_ACCOUNT" --project="$PROJECT" --display-name='Starts the weekly job'
  fi
  grant gcloud run jobs add-iam-policy-binding "$TICK_JOB" --project="$PROJECT" --region="$REGION" --member="serviceAccount:$SCHEDULER" --role=roles/run.invoker --format=none
  run gcloud scheduler jobs create http "$TICK_JOB" --project="$PROJECT" --location="$REGION" --schedule='50 5,11,17,23 * * *' --time-zone=Etc/UTC --http-method=POST \
    --uri="https://run.googleapis.com/v2/projects/$PROJECT/locations/$REGION/jobs/$TICK_JOB:run" --oauth-service-account-email="$SCHEDULER" --max-retry-attempts=3
  run gcloud scheduler jobs pause "$TICK_JOB" --project="$PROJECT" --location="$REGION"
fi

cat <<TEXT

Done$($DRY_RUN && printf ' (dry run: nothing was changed)' || true). What is left for you, in docs/cloud-setup.md:
   1. Put the key of the email service into the secret email-api-key. The server does not start without one, unless EMAIL_SIGN_IN is off.
   2. Only for signing in with Google: put its secret into google-client-secret.
   3. Only for a test that not everybody may join: put the list of addresses into allowed-emails.
   4. Before the world is made: put a secret number for its map into world-seed, or anybody can work the map out.
   5. Deploy from GitHub with "make the world", then switch the schedule on.
TEXT
