"""What catena-app-test reports and the verdict job reads: its exit codes and the forms of a
commit and an app id."""
from __future__ import annotations

import re

# The exit codes of `catena-app-test run` (catena-admin payload/engines/apptest/result.go).
EXIT_OK = 0
EXIT_FAILED = 1       # a leg failed
EXIT_BAD_INPUT = 2    # the app cannot run: a malformed input, or no release reads it
EXIT_INFRA = 3        # the host could not run it: no verdict
EXIT_CONFIG = 4       # the host's setup is wrong: no verdict, no retry

SHA = re.compile(r"[0-9a-f]{40}")
# An app id: a blueprints/<id> folder name (catena-admin payload/engines/apprepo).
SLUG = re.compile(r"[a-z0-9][a-z0-9-]{0,62}")

# GitHub caps a commit status description at 140 characters.
STATUS_MAX = 140
