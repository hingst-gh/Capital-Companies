# shellcheck shell=bash
# What bootstrap.sh and create-test-stack.sh share. It does nothing by itself.

# Names of the pieces inside the project. They say nothing about which project it is. .github/workflows/deploy.yml uses the same ones.
# shellcheck disable=SC2034 # the scripts that read this file use them
{
  SERVICE=game-server
  TICK_JOB=game-tick
  MIGRATE_JOB=game-migrate
  REGISTRY=game
  SQL_INSTANCE=game-db
  SQL_DATABASE=game
  SQL_USER=game
  RUNTIME_ACCOUNT=game-runtime
  SCHEDULER_ACCOUNT=game-scheduler
}
DRY_RUN=false

say() { printf '\n== %s\n' "$*"; }
note() { printf '   %s\n' "$*"; }
die() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }

# The value of a setting: what was given as an argument, or else what the person types.
ask() { # <variable> <question>
  local -n value=$1
  [[ -n $value ]] || read -rp "$2: " value || true
  [[ -n $value ]] || die "No answer to: $2"
}
# The value has to look right, so that a slip of the keyboard never ends up in a rule about who may deploy.
check() { # <value> <pattern> <what it is>
  [[ $1 =~ ^($2)$ ]] || die "This does not look like $3: $1"
}
confirm() { # <question>
  local answer=''
  if $DRY_RUN; then note "(would ask: $1 yes/no)"; return 0; fi
  read -rp "   $1 Type yes to go on: " answer || true
  [[ $answer == yes ]]
}

show() { printf '   $'; printf ' %q' "$@"; printf '\n'; }
run() {
  show "$@"
  $DRY_RUN || "$@"
}
# Whether something is there already. A dry run asks nothing of the cloud and takes it that nothing is.
exists() { ! $DRY_RUN && "$@" >/dev/null 2>&1; }

# Gives somebody a role. Waits for an account made a moment ago, and says what to do when the organization forbids it.
grant() {
  local out='' try
  show "$@"
  if $DRY_RUN; then return 0; fi
  for try in 1 2 3 4 5 6; do
    if out=$("$@" 2>&1); then return 0; fi
    case $out in
      *allowedPolicyMember* | *'permitted customer'* | *'permitted organization'*)
        printf '%s\n' "$out" >&2
        die "An organization policy refuses this grant. It is 'Domain restricted sharing' (constraints/iam.allowedPolicyMemberDomains, or its
newer form iam.managed.allowedPolicyMembers), which organizations made since May 2024 have from the start. This script does not change policies.
An administrator of the organization opens IAM & Admin > Organization Policies, finds that policy and adds the organization itself to the allowed
values: that lets in the service accounts and workload identity pools of its own projects and nobody from outside. Then run this script again." ;;
      *'does not exist'* | *'not found'* | *NOT_FOUND*) note "Not known everywhere yet, trying again in 10 seconds ($try of 6)"; sleep 10 ;;
      *) break ;;
    esac
  done
  printf '%s\n' "$out" >&2
  die 'The grant was refused. Nothing after it was done. The script can be run again.'
}
