#!/usr/bin/env bash
# Allocate a new private directory on the operator's backup volume.
set -eu
if [[ $# != 1 ]]; then
  echo 'Usage: bash scripts/create-recovery-dir.sh EXISTING_BACKUP_DIRECTORY' >&2
  exit 2
fi
parent=$(CDPATH= cd -- "$1" && pwd -P)
if probe=$(LC_ALL=C GIT_DISCOVERY_ACROSS_FILESYSTEM=1 git -C "$parent" rev-parse --git-dir 2>&1); then
  echo 'Choose a backup directory outside Git repositories.' >&2
  exit 1
elif [[ $probe != *'not a git repository'* ]]; then
  echo 'Unable to establish that the backup directory is outside Git repositories.' >&2
  exit 1
fi
umask 077
dir=$(mktemp -d -- "$parent/epomail-backup.XXXXXXXX")
if [[ $OSTYPE == msys* || $OSTYPE == cygwin* ]]; then
  # Git Bash's umask does not restrict an inherited NTFS DACL. Never hand out
  # the empty directory until only the current user can access its contents.
  trap 'rmdir -- "$dir"' EXIT
  native=$(cygpath -aw -- "$dir")
  EPOMAIL_BACKUP_DIR="$native" powershell.exe -NoProfile -NonInteractive -Command '
    $ErrorActionPreference = "Stop"
    $path = $env:EPOMAIL_BACKUP_DIR
    $user = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true, $false)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
      $user, "FullControl", "ContainerInherit,ObjectInherit", "None", "Allow"))
    [IO.Directory]::SetAccessControl($path, $acl)
    $actual = [IO.Directory]::GetAccessControl($path)
    $rules = $actual.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
    if (!$actual.AreAccessRulesProtected -or $rules.Count -ne 1 -or
        $rules[0].IdentityReference -ne $user -or $rules[0].AccessControlType -ne "Allow" -or
        $rules[0].FileSystemRights -ne "FullControl" -or $rules[0].InheritanceFlags -ne "ContainerInherit,ObjectInherit") {
      throw "Unable to verify private backup directory permissions."
    }
  '
  trap - EXIT
fi
printf '%s\n' "$dir"
