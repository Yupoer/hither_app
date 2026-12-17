#!/usr/bin/env python3
"""Publish an eligible iOS production OTA locally on Mac (default) or via GitHub Actions."""

import argparse
import sys

sys.dont_write_bytecode = True
from ios_release import (
    add_baseline_arguments,
    add_source_arguments,
    dispatch,
    main_guard,
    publish_local_ota,
    resolve_baseline_args,
)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    add_source_arguments(parser)
    add_baseline_arguments(parser)
    parser.add_argument("--actions", action="store_true",
                        help="Dispatch OTA via GitHub Actions instead of running locally.")
    parser.add_argument("--message", help="Custom EAS update message.")
    args = parser.parse_args(argv)
    if args.actions:
        dispatch("ota", args.source_sha, args.release_dir, args.backend_verified)
        return 0
    baseline_sha, artifacts_dir = resolve_baseline_args(args)
    publish_local_ota(
        args.source_sha,
        args.release_dir,
        baseline_sha=baseline_sha,
        artifacts_dir=artifacts_dir,
        backend_verified=args.backend_verified,
        message=args.message,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main_guard(main))
