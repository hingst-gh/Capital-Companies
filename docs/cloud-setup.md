# Setting up Google Cloud and the deployment

This guide is for the owner of the Google Cloud project. It has the steps to click and run, what they cost and how to undo them. The owner ran both scripts on 2027-01-01 and they finished. **The deployment has not been run yet**, so sections 4 and 5 are checked on one machine only, against stand-ins for the cloud.
`docs/deploy.md` says what the server needs and why.

Words in `<angle brackets>` are placeholders. This repository is public. Your project id and number, region, names of pool and provider, and every address with the project in it stay out of
its files, issues and pull requests. They go into GitHub's secrets only.

How it fits together:

1. `scripts/cloud/bootstrap.sh`, once: lets this repository's default branch deploy, without any key that could be stolen.
2. `scripts/cloud/create-test-stack.sh`, once: makes the database, the secrets, an empty service and the schedule.
3. `.github/workflows/deploy.yml`, each time you start it by hand: builds the server and puts it online after you approve.

Nobody but you ever signs in to Google for this. The AI sessions that write the code get no Google credential, and must not approve a deployment either.

## What it costs

List prices in US dollars for Iowa, read on 2027-01-02. Other regions can cost more.

| Piece | A month |
| --- | --- |
| Database: smallest shared size ($0.0105 an hour), 10 GB, backups | about $10, whether anybody plays or not |
| Server, no instance kept warm | $0 within the free 180,000 CPU seconds, then $0.000024 a CPU second and $0.0000025 a GB second |
| Weekly job, four times a day for ten minutes | $0 within the free 240,000 CPU seconds. It uses about 75,000 |
| Images | $0 for the first 0.5 GB, then $0.10 a GB. See [Keeping old images from piling up](#keeping-old-images-from-piling-up) |
| Seven secrets, one schedule, one budget alert | $0 while the secrets have six versions or fewer together, then $0.06 a version |
| GitHub Actions on a public repository | $0 |

The free amounts are for a whole billing account. Of what the bootstrap makes, only the image store can ever cost anything.

## 1. GitHub: the environment

Do this first. GitHub makes an environment without any protection when a workflow names one that does not exist.

1. In the repository: Settings > Environments > New environment, name `production`.
2. Tick **Required reviewers** and add yourself. Leave "Prevent self-review" off, or you could not approve what you started.
3. Take away the tick at **Allow administrators to bypass configured protection rules**.
4. Under **Deployment branches and tags** choose "Selected branches and tags" and add the default branch, by its exact name.
5. Also worth doing, in Settings > Rules: a rule for the default branch that allows changes by pull request only.

## 2. Cloud Shell: let GitHub in

1. Sign in to the Google Cloud console as the owner of the project, choose the project at the top, and open Cloud Shell (the `>_` button). Billing has to be switched on for the project. The free trial counts.
2. Get the code: `git clone https://github.com/<owner>/<name> && cd <name>`
3. Read the two numbers of the repository. Where `gh` is signed in: `gh api repos/<owner>/<name> --jq '.id,.owner.id'`. Without it: `curl -s https://api.github.com/repos/<owner>/<name> | jq '.id,.owner.id'`.
   The first is the repository, the second its owner.
4. Choose a region near the players with the lower "Tier 1" prices ([list](https://cloud.google.com/run/docs/locations)). Everything goes there, and moving later means starting over.
5. Look at what would happen, then do it:

```
bash scripts/cloud/bootstrap.sh --dry-run
bash scripts/cloud/bootstrap.sh
```

It asks for what it needs, says each step before doing it and can be run again. At the end it prints the values for GitHub.

**If it stops at "An organization policy refuses this grant":** organizations made since May 2024 allow roles only for people and accounts they know. The script says which policy it is and what an administrator adds to it.

## 3. Cloud Shell: the pieces for the test

```
bash scripts/cloud/create-test-stack.sh --dry-run
bash scripts/cloud/create-test-stack.sh
```

The bootstrap prints this command with its values. It names the price and asks before each piece. The database takes about ten minutes. Choose none of this in the console by hand, and above all not the
"Cloud SQL free trial instance": it is another kind of instance with its own end date.

Then give the server a key for sending email. **It does not start without one**, unless `EMAIL_SIGN_IN` is `off` ([Testing at the server's own address](#testing-at-the-servers-own-address)). For a first test that only asks whether the server runs, any made-up word will do, and sign-in codes are then not sent. What you type is not shown:

```
read -rs KEY && printf %s "$KEY" | gcloud secrets versions add email-api-key --project=<project id> --data-file=- && unset KEY
```

The secret of the Google sign-in goes into `google-client-secret` the same way, if you use it. A changed secret reaches the server with the next deployment.

**The map of the world.** A new world's cities follow from one number, its seed. The code is public, so whoever knows the seed can work the map out. Choose a whole number from 1 to 4,294,967,295,
typed without commas and not an obvious one, and put it in **before the world is made**. What you type is not shown and does not get into the history of the shell:

```
read -rs SEED && printf %s "$SEED" | gcloud secrets versions add world-seed --project=<project id> --data-file=- && unset SEED
```

Until you do, the secret holds the word `unset`, and the world's number is taken, which everybody can read in the code. The number goes into no file, issue, GitHub variable or field of the workflow: those fields are public. Only the run that makes the
world gets it. Its log says "made from the secret seed" or "made without WORLD_SEED", never the number. Afterwards a change does nothing, until the world is reset. If you made the pieces before there was a secret `world-seed` or `world-dice`, get the newest code
(`git pull`) and run `bash scripts/cloud/create-test-stack.sh` again with the same values **before the next deployment that makes a world**, which needs both. A second version may cost $0.06 a month until you destroy the first.

It does not keep the map secret for long once people play: they see the cities, and a program can try all seeds against those ([what that means](deploy.md#the-seed-of-the-map)).

**The dice of the world.** What players find when they survey land comes from another number, in the secret `world-dice`. You do nothing for it: the script makes it up at random when the secret is empty, stores it without showing it, and leaves it alone
when it runs again. It reaches the same one run as the seed.

## 4. GitHub: the values

Settings > Environments > `production`:

| Kind | Name | Value |
| --- | --- | --- |
| Secret | `GCP_PROJECT_ID`, `GCP_REGION`, `GCP_WORKLOAD_IDENTITY_PROVIDER` | as the bootstrap printed them |
| Variable | `ALLOWED_ORIGIN` | `https://<game address>`, without a path. Needed, also before anything is served there, unless `SERVE_GAME` is `1` |
| Variable | `EMAIL_FROM` | `Game <game@example.com>` with your own address. Needed, unless `EMAIL_SIGN_IN` is `off` |
| Variable | `API_ADDRESS` | Empty for the test: the service's own `run.app` address is used. Later `https://<server address>` |
| Variable | `GOOGLE_CLIENT_ID`, `EMAIL_PROVIDER`, `PASSKEY_RP_ID`, `COOKIE_DOMAIN` | only if used, see the settings in `docs/deploy.md` |
| Variable | `SERVE_GAME`, `EMAIL_SIGN_IN`, `LIMIT_SIGN_IN` | only for a test, see [Testing at the server's own address](#testing-at-the-servers-own-address) |

Last, the switch: Settings > Secrets and variables > Actions > **Variables** > New **repository** variable `DEPLOY_REPOSITORY_ID` with the number of the repository. Until it is there, every deployment you start is skipped.
It starts nothing by itself. Delete it to switch deployments off.

## 5. The first deployment

1. Put the seed of the map into `world-seed`, if you have not (section 3). Then Actions > "Deploy the server" > Run workflow, on the default branch, with the tick at **Make the world**.
   To open on a world in which the computer-run companies have already played for a while, also give a number of weeks (0 to 200, such as 60) in the field below it. Left at 0, the world is brand-new.
   This can only be chosen while there is no world: later the number is ignored ([what it does](deploy.md#the-tick-job)).
2. Open the run, press "Review deployments" and approve. Look at what you approve: the commit is named there.
3. It builds the image, brings the database up to date, gives the weekly job the new image, makes the world, starts the server and asks it at `/ready`. If one step fails, the later ones are not done.
   It may wait up to half an hour first, because nothing is changed around the end of a week.
4. Switch the schedule on:

```
gcloud scheduler jobs resume game-tick --project=<project id> --location=<region>
```

The address of the server is in the console under Cloud Run > `game-server`. `<that address>/ready` says `ok`. To play there, before the game has its
own address, see [Testing at the server's own address](#testing-at-the-servers-own-address).

Then have yourself told when a week fails: [Being told when a week fails](#being-told-when-a-week-fails).

From then on nothing is deployed until you say so. A change on the default branch starts no deployment, so changes can collect there. To put them online, start one by hand as in step 1, without the tick at
**Make the world**, and approve it. It takes the newest state of the default branch. To go back a version, revert the change on the default branch, then run the workflow and approve it. If the change brought a new
migration, the old version refuses to start on the newer database, so write a new change instead.

**When something fails:** the log of GitHub says which step. What the server or a job wrote itself is only in the console, under Cloud Run > the service or job > Logs, as GitHub's log is public.
"Permission denied" in the first minutes after the scripts: wait five minutes and run it again.

## Being told when a week fails

When a week cannot be resolved, the game stands still until somebody mends it. The weekly job then ends as failed, which you would only see by looking. This sends you an email. Do it once, after the first deployment.
It is done by clicking, because the command that makes an address for alerts is not in the released `gcloud` yet, only in its beta. **It has not been tried yet.**

First your address. It stays in Google Cloud and goes into no file:

1. In the Google Cloud console, choose the project at the top and open **Monitoring > Alerting**.
2. **Edit notification channels**. In the section **Email**, press **Add new**, type your address and a name for it, and **Save**.

Then the alert:

1. Open **Logging > Logs Explorer**. Put this into the **Query** pane and press **Run query**. Finding nothing is right, as long as no week has failed:

```
resource.type="cloud_run_job"
resource.labels.job_name="game-tick"
(textPayload:"is HELD" OR (logName:"cloudaudit.googleapis.com%2Fsystem_event" AND severity>=ERROR))
```

2. In the toolbar of **Query results**, open **Actions** and choose **Create log alert**.
3. Name it `A week failed`. In the documentation field write: `See "When a week is held" in docs/operator-tools.md`. **Next**.
4. The query is there already. **Next**.
5. Time between notifications: an hour, or the nearest that is offered. The job tries up to four times, and one email is enough. **Next**.
6. Choose your address and **Save**.

The first half of the last line finds a held week by the words the job writes. The second finds a run that failed in any other way, such as without a database, by the entry that Cloud Run writes itself. That the entry looks like this
comes from a [report by another company](https://blog.g-gen.co.jp/entry/create-alerts-for-cloud-run-with-terraform), not from Google's pages. So when a run has failed for the first time, check that an email came.

**What it does not notice:** a job that never starts, for instance because the schedule is still paused. Cloud Run > Jobs > `game-tick` shows when it last ran.

**Cost:** nothing now. [Google's price list](https://cloud.google.com/products/observability/pricing) says that alerting is charged from 2027-09-01 at the earliest: $0.35 a month for each metric in an alert, and for the data points it reads. This
alert reads log entries and no metric, and the list names no price for that kind. Look again before that date.

Read on 2027-01-02: [alerts from logs](https://docs.cloud.google.com/logging/docs/alerting/log-based-alerts), [addresses for alerts](https://docs.cloud.google.com/monitoring/support/notification-options),
[the beta command](https://docs.cloud.google.com/monitoring/alerts/using-channels-api).

## Testing at the server's own address

The server can give out the game's page itself. Then a test needs no domain, no host for the page and no email service: people open the server's address and sign in with Google. This is off unless you switch it on.
It has not been tried on Cloud Run or with Google yet.

**With `LIMIT_SIGN_IN` set to `open` instead of the list in step 3, anybody with a Google account who finds the address can join.** Google does not keep them out, also while the app is "in testing" there: that limit does not count for an app that asks for no more
than the email address ([Google's page](https://support.google.com/cloud/answer/15549945), read on 2027-01-02).

1. In Cloud Shell, read the address of the server. Use this one: the console may show a second address, which only leads to this one. Put it in no file, issue or GitHub variable:

```
gcloud run services describe game-server --project=<project id> --region=<region> --format='value(status.url)'
```

2. At Google, set up the consent screen and make a client of the type "Web application", as in "What the owner sets up for sign-in" in `docs/live-app.md`. Its redirect URI is `https://<server address>/sign-in/google/callback`,
   letter for letter. Put its secret into `google-client-secret`. What you type is not shown:

```
read -rs KEY && printf %s "$KEY" | gcloud secrets versions add google-client-secret --project=<project id> --data-file=- && unset KEY
```

3. Say who may sign in. If you made the pieces before there was a fifth secret, get the newest code (`git pull`) and run `bash scripts/cloud/create-test-stack.sh` again with the same values. It leaves what is there alone and adds
   the secret `allowed-emails`. Then put the list in: type the addresses on one line with commas between them, yours too, and press Enter. They do not get into the history of the shell:

```
read -r LIST && printf %s "$LIST" | gcloud secrets versions add allowed-emails --project=<project id> --data-file=- && unset LIST
```

4. In GitHub, Settings > Environments > `production`, add these variables:

| Variable | Value |
| --- | --- |
| `SERVE_GAME` | `1` |
| `LIMIT_SIGN_IN` | `1`: only the people on the list may sign in. `open`: everybody may join. With `SERVE_GAME`, the deployment stops when neither is there |
| `EMAIL_SIGN_IN` | `off`: no sign-in codes are sent, and the page does not offer them. `EMAIL_FROM` and the key in `email-api-key` are then not needed |
| `GOOGLE_CLIENT_ID` | the client ID from step 2 |

   Leave `API_ADDRESS`, `PASSKEY_RP_ID` and `COOKIE_DOMAIN` empty. `ALLOWED_ORIGIN` is not used while `SERVE_GAME` is `1`: the deployment puts in the server's own address.
5. Deploy as in section 5 and open the address from step 1.

Good to know:

- **To change the list**, do the command of step 3 again with the whole list, then deploy again. Somebody taken off it is signed out at their next click. Their account and company stay.
- The address has to be the one of the person's Google account, with its dots. Capitals do not matter. Everybody else reads that the test is by invitation.
- Each change adds a version of the secret. Old ones can be destroyed in the console under Secret Manager.
- **A fingerprint or face sign-in made at this address will not work at the final one.** People sign in with Google there and add it again.
- This is for testing. Once the page has a host of its own, delete `SERVE_GAME`, set `ALLOWED_ORIGIN` and `API_ADDRESS`, add the new redirect URI at Google, and deploy. Decide then about the other two switches as well.

## Keeping old images from piling up

Each deployment adds an image to the store and none goes away by itself. This tells Google to keep the 5 newest versions in the store `game` and delete the others. Run it once in Cloud Shell, any time after the bootstrap:

```
cat > keep-newest.json <<'JSON'
[
  { "name": "keep-newest", "action": { "type": "Keep" }, "mostRecentVersions": { "keepCount": 5 } },
  { "name": "delete-the-rest", "action": { "type": "Delete" }, "condition": { "tagState": "any" } }
]
JSON
gcloud artifacts repositories set-cleanup-policies game --project=<project id> --location=<region> --policy=keep-newest.json --no-dry-run
```

Both rules are needed: the second chooses every image, and the first wins over it for the 5 newest. Google cleans up in the background, and a new rule takes about a day to work. Deleted images do not come back. With `--dry-run` instead of
`--no-dry-run` nothing is deleted. To see the rules: `gcloud artifacts repositories list-cleanup-policies game --project=<project id> --location=<region>`.
Google's page: [cleanup policies](https://docs.cloud.google.com/artifact-registry/docs/repositories/cleanup-policy), read on 2027-01-02.

## Why a fork cannot deploy

A fork can change its own copy of the workflow, so the guards that count against a fork are those at Google and the environment. The ones in `deploy.yml` also keep mistakes and pull requests from starting anything.

| Guard | Where |
| --- | --- |
| The workflow starts by hand only, never for a push or a pull request. Only people who may write to the repository can start it | `deploy.yml`, `on:` |
| The job runs only where the repository variable holds the repository's own number. Forks do not get variables | `deploy.yml`, `if:` |
| The job runs only for the default branch | `deploy.yml`, `if:`, and the branch rule of the environment |
| You approve each run, and the secrets are not handed out before that. Forks get no secrets | environment `production` |
| Google takes a token only from the repository with this number and the owner with that number. A fork has other numbers, and GitHub signs them | the condition in `bootstrap.sh` |
| ... and only for the default branch. A pull request has another `ref` | same |
| ... and only from a job in the environment `production` | same |
| ... and only when started by hand or by a push. The rule still accepts a push, but the workflow no longer starts for one. The kinds of run that outsiders can set off on the default branch are left out | same |

If somebody got past all of them, they could put an image into the one store, change or delete one service and two jobs, run them under the server's account and see what else runs in Cloud Run. Code run that way reads the server's secrets and the
database. It could not make or delete a database, give anybody a role or touch another project.

What this does **not** protect against: a bad change that you merge and approve yourself. The actions of others that the workflow uses are fixed to one exact version each.

## Before the free trial ends

The trial ends after 90 days or when the $300 are used up, whichever is first. Google then **stops everything**, and deletes it for good if you do not upgrade within 30 days. So some days before:

- **To go on:** Billing > Upgrade. What is left of the credit stays usable until the 90 days are over. From then on the prices above are charged. The budget alert only sends emails and stops nothing.
- **To stop:** save what you want to keep (`copy save` in `docs/operator-tools.md`), then take it down as below.

The trial gives no larger quotas. Nothing here needs any.

## Taking it down

First delete the repository variable `DEPLOY_REPOSITORY_ID` in GitHub. Then, if the project holds nothing else, delete all of it at once. Google keeps it for 30 days in case you change your mind:

```
gcloud projects delete <project id>
```

Or piece by piece. **The database is gone after this, and its backups sooner or later**: look under Cloud SQL > Backups whether any are kept, as they are charged.

```
P=<project id> R=<region> POOL=<pool name>
gcloud scheduler jobs delete game-tick --project=$P --location=$R
gcloud run services delete game-server --project=$P --region=$R
gcloud run jobs delete game-tick --project=$P --region=$R
gcloud run jobs delete game-migrate --project=$P --region=$R
gcloud sql instances patch game-db --project=$P --no-deletion-protection
gcloud sql instances delete game-db --project=$P
for s in database-url auth-secret email-api-key google-client-secret allowed-emails world-seed world-dice; do gcloud secrets delete $s --project=$P; done
gcloud artifacts repositories delete game --project=$P --location=$R
gcloud iam workload-identity-pools delete $POOL --project=$P --location=global
gcloud iam service-accounts delete game-runtime@$P.iam.gserviceaccount.com --project=$P
gcloud iam service-accounts delete game-scheduler@$P.iam.gserviceaccount.com --project=$P
```

The pool can be brought back for 30 days, and `bootstrap.sh` does that when it is run again with the same name. In IAM & Admin > IAM, remove what is left of the deleted accounts. Delete the budget under Billing > Budgets & alerts, and in
GitHub the environment `production`.

Stopping the database instead of deleting it saves almost nothing: its address then costs $0.01 an hour, and the disk is charged as before.
