#!/usr/bin/env python3
"""Build a pinned production IPA locally, with optional submission once startup evidence passes."""

import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import plistlib
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
from uuid import UUID
import zipfile

sys.dont_write_bytecode = True
REPO = Path(__file__).resolve().parents[1]
MOBILE = REPO / 'apps/mobile'
SHA = re.compile(r'[0-9a-f]{40}\Z')


def load_helper(name, filename):
    spec = importlib.util.spec_from_file_location(name, REPO / 'scripts' / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


GATE = load_helper('local_release_launch_gate', 'run-ios-release-launch.py')
SYMBOLS = load_helper('local_release_symbols', 'retain-ios-debug-symbols.py')
RELEASE = load_helper('local_release_admission', 'ios_release.py')
UPLOAD = load_helper('local_release_upload', 'ios-release-upload.py')
RECORD = load_helper('local_release_record', 'record-ios-binary.py')


def run(command, *, cwd=MOBILE, env=None, log=None, timeout=600):
    if log is None:
        return subprocess.check_output(command, cwd=cwd, env=env, text=True,
                                       stderr=subprocess.PIPE, timeout=timeout).strip()
    with Path(log).open('w') as stream:
        result = subprocess.run(command, cwd=cwd, env=env, stdout=stream,
                                stderr=subprocess.STDOUT, timeout=timeout)
    if result.returncode:
        raise RuntimeError(f'{command[0]} failed ({result.returncode}); see {log}')
    return ''


def read_json(path):
    result = json.loads(path.read_text())
    if not isinstance(result, dict):
        raise ValueError(f'Expected JSON object: {path}')
    return result


def write_json(path, data):
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(json.dumps(data, indent=2, sort_keys=True) + '\n')
    temporary.replace(path)


def digest(path):
    return SYMBOLS.sha256(path)


def tree_digest(path):
    result = hashlib.sha256()
    for entry in sorted(path.rglob('*')):
        relative = entry.relative_to(path).as_posix()
        if entry.is_symlink():
            value = 'link:' + os.readlink(entry)
        elif entry.is_file():
            value = digest(entry)
        else:
            continue
        result.update((relative + '\0' + value + '\n').encode())
    return result.hexdigest()


def prepare_directory(path):
    if not path.is_absolute() or path.is_symlink():
        raise ValueError('release-dir must be an absolute non-symlink private directory')
    path = path.resolve()
    if path == REPO or REPO in path.parents:
        raise ValueError('release-dir must be outside the checkout')
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.stat().st_uid != os.getuid() or path.stat().st_mode & 0o077:
        raise ValueError('release-dir must be owned by the current user with mode 0700')
    return path


def require_source(source):
    if not SHA.fullmatch(source):
        raise ValueError('source-sha must be 40 lowercase hexadecimal characters')
    if run(['git', 'rev-parse', 'HEAD'], cwd=REPO) != source:
        raise ValueError('checkout HEAD differs from source-sha')
    if run(['git', 'status', '--porcelain', '--untracked-files=all'], cwd=REPO):
        raise ValueError('the pinned checkout must be clean, including untracked files')


@contextmanager
def release_lock(output):
    with (output / '.local-release.lock').open('a') as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise RuntimeError('another local release is using this release-dir') from error
        yield


def validate_metadata(app, config, platform):
    info = plistlib.loads((app / 'Info.plist').read_bytes())
    updates = plistlib.loads((app / 'Expo.plist').read_bytes())
    if (info.get('CFBundleIdentifier') != 'app.hither.mobile'
            or info.get('CFBundleShortVersionString') != config['version']
            or info.get('CFBundleSupportedPlatforms') != [platform]
            or not re.fullmatch(r'[0-9]+', str(info.get('CFBundleVersion', '')))
            or updates.get('EXUpdatesEnabled') is not True
            or updates.get('EXUpdatesRuntimeVersion') != config['runtimeVersion']
            or updates.get('EXUpdatesURL') != config['updates']['url']
            or updates.get('EXUpdatesRequestHeaders', {}).get('expo-channel-name') != 'production'):
        raise ValueError('built App metadata does not match the production source')
    return info


def verify_ipa(ipa, archive, output, source, config):
    if ipa.is_symlink() or not ipa.is_file():
        raise ValueError('the local build must produce a regular Hither.ipa')
    if archive.is_symlink() or not archive.is_dir():
        raise ValueError('matching Hither.xcarchive is required beside the IPA')
    try:
        verification = UPLOAD.verify_ipa(ipa, source, digest(ipa), config,
                                         temporary_dir=local_environment(output)['TMPDIR'])
    except (KeyError, TypeError, zipfile.BadZipFile, plistlib.InvalidFileException) as error:
        raise ValueError('the local build produced an invalid IPA') from error
    for binary in verification['binaries']:
        executable = binary['executable']
        matches = [candidate for candidate in (archive / 'dSYMs').glob('*.dSYM')
                   if (candidate / 'Contents/Resources/DWARF' / executable).is_file()
                   and SYMBOLS.dwarf_uuids(candidate / 'Contents/Resources/DWARF' / executable) == binary['uuids']]
        if len(matches) != 1:
            raise ValueError(f'archive must contain exactly one matching dSYM for {executable}')
    UPLOAD.ensure_artifact_receipt(output / 'ipa-receipt.json', verification)
    return verification


def identity(source, output):
    return {'sourceSha': source, 'ipaPath': str(output / 'Hither.ipa'),
            'archivePath': str(output / 'Hither.xcarchive')}


def check_identity(receipt, expected):
    if any(receipt.get(key) != value for key, value in expected.items()):
        raise ValueError('existing local build belongs to different source or paths')


def existing_ipa(source, output):
    expected = identity(source, output)
    receipt_path = output / 'local-build.json'
    intent_path = output / 'local-build-intent.json'
    ipa = output / 'Hither.ipa'
    if receipt_path.exists():
        receipt = read_json(receipt_path)
        check_identity(receipt, expected)
        if not ipa.is_file() or receipt.get('ipaSha256') != digest(ipa):
            raise ValueError('existing IPA does not match local-build.json digest')
        return receipt
    if intent_path.exists():
        check_identity(read_json(intent_path), expected)
        if not ipa.is_file():
            raise ValueError('previous EAS build outcome is unknown; inspect it before starting another build')
        return expected
    if ipa.exists() or (output / 'Hither.xcarchive').exists():
        raise ValueError('existing IPA/archive has no matching source receipt or build intent')
    return None


def local_environment(output):
    env = dict(os.environ)
    # EAS resolves the project before loading its production environment.
    env.pop('EAS_BUILD_PROFILE', None)
    temporary = output / 'build-tmp'
    temporary.mkdir(exist_ok=True)
    env.update(CI='1', TMPDIR=str(temporary) + '/')
    return env


def preflight_tools(env):
    run(['xcodebuild', '-version'], env=env)
    run(['xcrun', '--sdk', 'iphoneos', '--show-sdk-version'], env=env)
    pod_version = run(['pod', '--version'], env=env).splitlines()[-1].strip()
    if not (MOBILE / 'ios/Podfile.lock').read_text().rstrip().endswith('COCOAPODS: ' + pod_version):
        raise ValueError('installed CocoaPods must match Podfile.lock')


def eas_command():
    return RELEASE.eas_command()


def prepare_dependencies(source, output, env):
    marker = output / 'dependencies.json'
    node = run(['node', '--version'], env=env)
    RELEASE.require_node_version(node, MOBILE / 'package.json')
    expected = {'sourceSha': source, 'node': node, 'checkout': str(REPO)}
    if not marker.exists() or read_json(marker) != expected or not (MOBILE / 'node_modules').is_dir():
        run(['npm', 'ci', '--include=dev'], env=env, log=output / 'npm-ci.log', timeout=1800)
        write_json(marker, expected)
    run(['npm', 'run', 'verify:runtime'], env=env, log=output / 'verify-runtime.log')


def build_ipa(source, output, config, env, *, fresh=False):
    receipt = existing_ipa(source, output)
    if fresh and receipt is not None:
        raise ValueError('submission requires an IPA built in this invocation')
    ipa, archive = output / 'Hither.ipa', output / 'Hither.xcarchive'
    eas_cmd = eas_command()
    if receipt is None:
        preflight_tools(env)
        prepare_dependencies(source, output, env)
        write_json(output / 'local-build-intent.json', {
            **identity(source, output), 'status': 'unknown', 'createdAt': datetime.now(timezone.utc).isoformat()})
        build_env = {**env, 'GYM_ARCHIVE_PATH': str(archive),
                     'GYM_DERIVED_DATA_PATH': str(output / 'device-derived-data'),
                     'GYM_BUILDLOG_PATH': str(output / 'gym-logs'),
                     'EAS_LOCAL_BUILD_WORKINGDIR': str(output / 'eas-work'),
                     'EAS_LOCAL_BUILD_SKIP_CLEANUP': '1'}
        expo_plist = MOBILE / 'ios/Hither/Supporting/Expo.plist'
        original = expo_plist.read_bytes()
        try:
            run([*eas_cmd, 'build', '--platform', 'ios', '--profile', 'production', '--local',
                 '--non-interactive', '--output', str(ipa)], env=build_env,
                log=output / 'eas-build.log', timeout=10800)
        finally:
            # EAS CLI can strip the trailing newline while preparing its archive.
            if original.endswith(b'\n') and expo_plist.read_bytes() == original[:-1]:
                expo_plist.write_bytes(original)
    verification = verify_ipa(ipa, archive, output, source, config)
    metadata = {name: verification[name] for name in ('appVersion', 'runtimeVersion', 'channel', 'binaries', 'ipaSha256')}
    cli_version = (receipt or {}).get('easCliVersion') or RELEASE.eas_cli_version(eas_cmd, cwd=MOBILE, env=env)
    receipt = {**(receipt or {}), **identity(source, output), **metadata,
               'easUpload': (receipt or {}).get('easUpload', 'not_attempted'),
               'build': verification['buildNumber'], 'schemaVersion': 1, 'easCliVersion': cli_version,
               'deviceAcceptance': 'not_verified'}
    return receipt, verification


def select_simulator(requested, devices, runtimes):
    available = {row['identifier']: row for row in runtimes['runtimes']
                 if row.get('isAvailable') and row.get('identifier', '').startswith('com.apple.CoreSimulator.SimRuntime.iOS-')}
    candidates = [(device, available[runtime]) for runtime, rows in devices['devices'].items()
                  if runtime in available for device in rows
                  if device.get('isAvailable') and device.get('state') == 'Booted'
                  and (requested is None or device.get('udid') == requested)]
    if len(candidates) != 1:
        raise ValueError('specify --simulator with exactly one available booted iOS device')
    device, runtime = candidates[0]
    UUID(device['udid'])
    return device['udid'], runtime


def reusable_launch(output, source, runtime, config, app):
    path = output / 'startup' / 'launch-receipt.json'
    if not path.exists():
        return None
    receipt = read_json(path)
    if (receipt.get('sourceSha') != source or receipt.get('appVersion') != config['version']
            or receipt.get('runtimeId') != runtime['identifier']
            or receipt.get('runtimeBuild') != runtime['buildversion']
            or receipt.get('validationScope') != 'source_equivalent_release_simulator'
            or receipt.get('environment') != 'production'
            or receipt.get('configuration') != 'Release'
            or receipt.get('channel') != 'production'
            or receipt.get('runtimeVersion') != config['runtimeVersion']
            or not app.is_dir() or receipt.get('appSha256') != tree_digest(app)):
        raise ValueError('existing startup evidence does not match source, simulator runtime, or App')
    check_launches(receipt, path.parent)
    return receipt


def check_launches(receipt, directory):
    launches = receipt.get('launches')
    if not isinstance(launches, list) or len(launches) != 2:
        raise ValueError('startup receipt requires two cold starts')
    for attempt, launch in enumerate(launches, 1):
        screenshot = directory / f'cold-start-{attempt}.png'
        if (launch.get('attempt') != attempt or launch.get('phase') not in GATE.BOOT_PHASES
                or not screenshot.is_file() or launch.get('screenshotSha256') != digest(screenshot)
                or launch.get('screenshotBytes') != screenshot.stat().st_size):
            raise ValueError('retained startup screenshot evidence is missing or changed')


def confirm_submission(output, source, verification):
    """Stand in for the manual pre-upload review with the checks it covered."""
    path = output / 'startup' / 'launch-receipt.json'
    startup = read_json(path)
    if (startup.get('sourceSha') != source or startup.get('appVersion') != verification['appVersion']
            or startup.get('runtimeVersion') != verification['runtimeVersion']
            or startup.get('channel') != 'production' or startup.get('configuration') != 'Release'):
        raise ValueError('startup evidence does not belong to this release')
    check_launches(startup, path.parent)
    eas = read_json(MOBILE / 'eas.json')
    # Remote auto-increment is what keeps a fresh build from reusing a build number App Store Connect already has.
    if eas.get('cli', {}).get('appVersionSource') != 'remote' or eas['build']['production'].get('autoIncrement') is not True:
        raise ValueError('production builds must take remote auto-incremented build numbers')


def simulator_stage(args, output):
    config = read_json(MOBILE / 'app.json')['expo']
    env = GATE.production_profile_environment(local_environment(output), read_json(MOBILE / 'eas.json'))
    env.update(EAS_BUILD_PROFILE='production', NODE_ENV='production')
    GATE.require_production_environment(env)
    simulator, runtime = select_simulator(args.simulator,
        json.loads(run(['xcrun', 'simctl', 'list', 'devices', '--json'])),
        json.loads(run(['xcrun', 'simctl', 'list', 'runtimes', '--json'])))
    derived = output / 'simulator-derived-data'
    app = derived / 'Build/Products/Release-iphonesimulator/Hither.app'
    evidence = reusable_launch(output, args.source_sha, runtime, config, app)
    if evidence:
        return evidence
    prepare_dependencies(args.source_sha, output, env)
    pod_version = run(['pod', '--version'], env=env).splitlines()[-1].strip()
    lock = (MOBILE / 'ios/Podfile.lock').read_text().rstrip()
    if not lock.endswith('COCOAPODS: ' + pod_version):
        raise ValueError('installed CocoaPods must match Podfile.lock')
    xcode = run(['xcodebuild', '-version'])
    app_receipt_path = output / 'simulator-build.json'
    build_identity = {'sourceSha': args.source_sha, 'configuration': 'Release', 'environment': 'production',
                      'channel': 'production', 'runtimeId': runtime['identifier'],
                      'runtimeBuild': runtime['buildversion'], 'xcode': xcode, 'appPath': str(app)}
    if app_receipt_path.exists():
        existing = read_json(app_receipt_path)
        check_identity(existing, build_identity)
        if existing.get('appSha256') != tree_digest(app):
            raise ValueError('retained simulator App differs from its build receipt')
    else:
        privacy = REPO / GATE.PRIVACY_PATH
        original_privacy = privacy.read_bytes()
        run(['pod', 'install', '--deployment'], cwd=MOBILE / 'ios', env=env,
            log=output / 'pod-install.log', timeout=1800)
        GATE.verify_ios_source_equivalence()
        privacy.write_bytes(original_privacy)
        plist = MOBILE / 'ios/Hither/Supporting/Expo.plist'
        node_config = MOBILE / 'ios/.xcode.env.local'
        original_plist = plist.read_bytes()
        original_node = node_config.read_bytes() if node_config.exists() else None
        node = shutil.which('node', path=env.get('PATH'))
        try:
            plist.write_bytes(GATE.production_simulator_plist(original_plist))
            node_config.write_text('export NODE_BINARY=' + shlex.quote(node) + '\n')
            run(['xcodebuild', '-workspace', str(MOBILE / 'ios/Hither.xcworkspace'), '-scheme', 'Hither',
                 '-configuration', 'Release', '-sdk', 'iphonesimulator', '-destination',
                 f'platform=iOS Simulator,id={simulator}', '-derivedDataPath', str(derived),
                 'ONLY_ACTIVE_ARCH=YES', 'CODE_SIGNING_ALLOWED=YES', 'CODE_SIGN_IDENTITY=-', 'build'],
                env=env, log=output / 'simulator-build.log', timeout=10800)
        finally:
            plist.write_bytes(original_plist)
            if original_node is None:
                node_config.unlink(missing_ok=True)
            else:
                node_config.write_bytes(original_node)
        GATE.verify_ios_source_equivalence()
        validate_metadata(app, config, 'iPhoneSimulator')
        write_json(app_receipt_path, {**build_identity, 'appSha256': tree_digest(app)})
    info = validate_metadata(app, config, 'iPhoneSimulator')
    # simctl launchd cannot create stdout/stderr files reliably on external volumes.
    internal = Path(tempfile.mkdtemp(prefix='hither-release-launch-', dir='/private/tmp'))
    write_json(output / 'startup-attempt.json', {'sourceSha': args.source_sha, 'internalOutput': str(internal)})
    launch_env = {**env, 'TMPDIR': str(internal) + '/'}
    destination = output / 'startup'
    destination.mkdir(exist_ok=True)
    try:
        run([sys.executable, str(MOBILE / 'scripts/verify-ios-release-launch.py'), '--check-exit-observer'],
            env=launch_env, timeout=20)
        run([sys.executable, str(MOBILE / 'scripts/verify-ios-release-launch.py'), '--app', str(app),
             '--simulator', simulator, '--build', str(info['CFBundleVersion']), '--output', str(internal)],
            env=launch_env, log=internal / 'cold-launch-run.log', timeout=300)
        result = read_json(internal / 'launch-result.json')
        evidence = GATE.receipt_from_launch(args.source_sha, config['version'], str(info['CFBundleVersion']),
                                             runtime, simulator, result, internal)
        evidence.update(appSha256=tree_digest(app), configuration='Release', environment='production',
                        channel='production', runtimeVersion=config['runtimeVersion'], xcode=xcode)
    finally:
        shutil.copytree(internal, destination, dirs_exist_ok=True)
    write_json(destination / 'launch-receipt.json', evidence)
    return evidence


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source-sha', required=True)
    parser.add_argument('--release-dir', type=Path, required=True)
    parser.add_argument('--simulator', help='booted iOS UDID; defaults to the only booted iOS device')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--build-only', action='store_true')
    mode.add_argument('--submit', action='store_true', help='submit a fresh build once its startup evidence passes')
    mode.add_argument('--_simulator-stage', action='store_true', help=argparse.SUPPRESS)
    parser.add_argument('--backend-verified', action='store_true')
    parser.add_argument('--transport', choices=('eas', 'apple'), help='upload transport for --submit (default: eas)')
    args = parser.parse_args(argv)
    if args.transport and not args.submit:
        parser.error('--transport requires --submit')
    if args.submit and not args.backend_verified:
        parser.error('--submit requires --backend-verified')
    require_source(args.source_sha)
    output = prepare_directory(args.release_dir)
    if sys.platform != 'darwin':
        raise ValueError('local iOS builds require macOS')
    os.umask(0o077)
    if args._simulator_stage:
        simulator_stage(args, output)
        return
    with release_lock(output):
        if args.submit and any(path.name != '.local-release.lock' for path in output.iterdir()):
            raise ValueError('--submit requires a new empty release directory; inspect retained attempts before retrying')
        write_json(output / 'ci-admission.json', RELEASE.require_master_ci(args.source_sha))
        config = UPLOAD.read_source(REPO, args.source_sha)
        env = local_environment(output)
        receipt, verification = build_ipa(args.source_sha, output, config, env, fresh=args.submit)
        require_source(args.source_sha)
        write_json(output / 'local-build.json', receipt)
        if not args.build_only:
            command = [sys.executable, str(Path(__file__).resolve()), '--source-sha', args.source_sha,
                       '--release-dir', str(output), '--_simulator-stage']
            if args.simulator:
                command.extend(['--simulator', args.simulator])
            run([*eas_command(), 'env:exec', 'production', shlex.join(command), '--non-interactive'],
                env=env, log=output / 'simulator-route.log', timeout=14400)
            receipt['startupEvidence'] = str(output / 'startup/launch-receipt.json')
            receipt['visualReview'] = 'pending'
            write_json(output / 'local-build.json', receipt)
        print(f'Local release artifacts: {output / "local-build.json"}', flush=True)
        if not args.submit:
            return 0

        confirm_submission(output, args.source_sha, verification)
        require_source(args.source_sha)
        receipt['visualReview'] = 'automated'
        print(f'Submitting version {verification["appVersion"]} build {verification["buildNumber"]}.', flush=True)
        upload_state = 'appleUpload' if args.transport == 'apple' else 'easUpload'
        receipt[upload_state] = 'unknown'
        write_json(output / 'local-build.json', receipt)
        submit = UPLOAD.submit_direct if args.transport == 'apple' else UPLOAD.submit_ipa
        submission = submit(REPO, output, verification, config)
        receipt[upload_state] = submission.get('easStatus', submission.get('status'))
        write_json(output / 'local-build.json', receipt)
        code = UPLOAD.show_submission(submission)
        if receipt[upload_state] == 'uploaded':
            try:
                RECORD.record(receipt)
            except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
                print(f'Upload succeeded, but the binary record was not merged: {error}\n'
                      f'Run scripts/record-ios-binary.py --release-dir {output}', file=sys.stderr)
        return code


if __name__ == '__main__':
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print('Interrupted. Keep the release directory and inspect its submission evidence.', file=sys.stderr)
        sys.exit(130)
    except (OSError, EOFError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        print(f'Local iOS release failed: {error}', file=sys.stderr)
        sys.exit(1)
