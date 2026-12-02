"""Exercise the OpenWrt daemon with BusyBox ash and a local portal."""
import json
import fcntl
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, urlsplit


DAEMON = (Path(__file__).resolve().parents[1] /
          "luci-app-zhku-campus-auth/files/usr/libexec/zhku-campus-auth")
TEST_PASSWORD = 'fake \\n " &+= $'
LOGIN_FIELDS = [
    ("DDDDD", "fake account"), ("upass", TEST_PASSWORD), ("0MKKey", "123456"),
    ("R1", "0"), ("R2", ""), ("R3", "0"), ("R6", "0"), ("para", "00"),
    ("v6ip", ""), ("terminal_type", "1"),
]


class PortalTest(unittest.TestCase):
    def run_guard(self, scenario, expected, username="fake account", profile="", probe=False):
        requests = []
        statuses = 0
        portal_online = scenario in ("manual-switch", "logout-unverified")

        class Portal(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_GET(self):
                nonlocal statuses, portal_online
                url = urlsplit(self.path)
                requests.append((url.path, parse_qsl(url.query, keep_blank_values=True)))
                code = 200
                if url.path == "/drcom/chkstatus":
                    statuses += 1
                    state = int(portal_online or scenario == "already-online" or
                                (scenario == "success" and statuses > 1))
                    info = {"result": state, "v46ip": "192.0.2.5", "olmac": "001122aabbcc",
                            "uid": 'online"account\\01'}
                    if scenario == "already-online":
                        info.update(v4ip='not-an-ip"', olmac='invalid"mac')
                    body = "campusAuth(%s);" % json.dumps(info)
                    if scenario == "unknown":
                        body = 'foreignCallback({"result":0});'
                    if scenario == "redirect":
                        code = 302
                elif url.path == "/a79.htm":
                    body = 'var vlanid = "4094";'
                elif url.path == "/eportal/portal/page/loadConfig":
                    md5 = int(scenario == "md5")
                    body = 'campusAuth({"data":{"login_method":0,"en_md5":%s}});' % md5
                elif url.path == "/drcom/login":
                    if scenario == "manual-switch":
                        portal_online = True
                    body = 'campusAuth({"result":1});'
                elif url.path == "/drcom/logout":
                    if scenario == "manual-switch":
                        portal_online = False
                    body = 'campusAuth({"result":1});'
                else:
                    code, body = 404, ""
                self.send_response(code)
                self.end_headers()
                self.wfile.write(body.encode())

        with tempfile.TemporaryDirectory() as folder, ThreadingHTTPServer(("127.0.0.1", 0), Portal) as server:
            root = Path(folder)
            worker = threading.Thread(target=server.serve_forever)
            worker.start()
            try:
                origin = "http://127.0.0.1:%s" % server.server_port
                source = DAEMON.read_text().replace("office=http://10.255.255.254", "office=" + origin)
                source = source.replace('config_server="$office:801"', 'config_server="$office"')
                source = source.replace("run_dir=/var/run/zhku-campus-auth", 'run_dir="' + folder + '/run"')
                script = root / "daemon"
                script.write_text(source)
                uci = root / "uci"
                uci.write_text("""#!/bin/sh
case "$3" in
*.enabled) echo 1 ;;
*.active_profile) printf '%s\\n' "$TEST_PROFILE" ;;
*.account_test) echo account ;;
*.account_test.username) printf '%s\\n' "$TEST_USERNAME" ;;
*.account_test.password) printf '%s\\n' "$TEST_PASSWORD" ;;
*.main.username) [ -z "$TEST_PROFILE" ] || exit 1; printf '%s\\n' "$TEST_USERNAME" ;;
*.main.password) [ -z "$TEST_PROFILE" ] || exit 1; printf '%s\\n' "$TEST_PASSWORD" ;;
*.interval) echo 30 ;;
esac
""")
                uci.chmod(0o755)
                # The CI host has jq rather than OpenWrt's jsonfilter. The
                # adapter implements only the scalar -e queries used here.
                if shutil.which("jsonfilter") is None:
                    adapter = root / "jsonfilter"
                    adapter.write_text('#!/bin/sh\nexec jq -er "select(type == \\"object\\") | ${2#@} // empty"\n')
                    adapter.chmod(0o755)
                env = dict(os.environ, PATH=folder + os.pathsep + os.environ["PATH"],
                           TEST_USERNAME=username, TEST_PASSWORD=TEST_PASSWORD, TEST_PROFILE=profile)
                command = ["busybox", "ash", str(script)]
                if scenario in ("manual-switch", "logout-unverified"):
                    def action(*args):
                        return json.loads(subprocess.check_output(command + list(args), env=env, timeout=10))

                    if scenario == "logout-unverified":
                        self.assertEqual(action("--logout")["state"], "logout_failed")
                        return requests

                    self.assertEqual(action("--login", "account_test")["state"], "already_online")
                    with (root / "run/lock").open("w") as lock:
                        fcntl.flock(lock, fcntl.LOCK_EX)
                        self.assertEqual(action("--logout")["state"], "busy")
                    reply = action("--logout")
                    self.assertEqual(reply["state"], "offline")
                    self.assertTrue(reply["guardPaused"])
                    before = len(requests)
                    guard = subprocess.Popen(command, env=env, start_new_session=True)
                    try:
                        time.sleep(0.3)
                        self.assertEqual(len(requests), before)
                    finally:
                        os.killpg(guard.pid, signal.SIGTERM)
                        guard.wait(timeout=5)
                    reply = action("--login", "account_test")
                    self.assertEqual(reply["state"], "online")
                    self.assertFalse(reply["guardPaused"])
                    return requests
                if probe:
                    output = subprocess.check_output(["busybox", "ash", str(script), "--status"],
                                                     env=env, timeout=10)
                    state = json.loads(output)
                    self.assertEqual(state["state"], expected)
                    self.assertEqual(state["onlineAccount"], 'online"account\\01')
                    self.assertFalse((root / "run").exists())
                    return requests
                proc = subprocess.Popen(command, env=env, start_new_session=True,
                                        stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                try:
                    until = time.monotonic() + 8
                    while time.monotonic() < until:
                        state_file = root / "run/status"
                        if state_file.exists() and json.loads(state_file.read_text())["state"] == expected:
                            break
                        time.sleep(0.02)
                    else:
                        self.fail(state_file.read_text() if state_file.exists() else "daemon did not publish state")
                finally:
                    # Signal the entire test process group so a sleep started
                    # just before shutdown cannot keep its inherited pipes open.
                    os.killpg(proc.pid, signal.SIGTERM)
                    output = proc.communicate(timeout=5)
                self.assertEqual(proc.returncode, 0)
                self.assertNotIn(TEST_PASSWORD.encode(), b"".join(output))
                self.assertEqual(state_file.stat().st_mode & 0o777, 0o600)
                self.assertNotIn(TEST_PASSWORD, state_file.read_text())
                state = json.loads(state_file.read_text())
                if expected == "online":
                    self.assertEqual(state["ip"], "192.0.2.5")
                    self.assertEqual(state["mac"], "" if scenario == "already-online" else "001122aabbcc")
                    self.assertEqual(state["onlineAccount"], 'online"account\\01')
            finally:
                server.shutdown()
                worker.join()
        return requests

    def test_offline_login_checks_vlan_and_verifies_online(self):
        requests = self.run_guard("success", "online", profile="account_test")
        self.assertEqual([path for path, _ in requests], [
            "/drcom/chkstatus", "/a79.htm", "/eportal/portal/page/loadConfig",
            "/drcom/login", "/drcom/chkstatus"
        ])
        self.assertIn(("wlan_vlan_id", "4094"), requests[2][1])
        self.assertEqual(requests[3][1][1:11], LOGIN_FIELDS)

    def test_unknown_redirect_online_and_invalid_credentials_do_not_submit(self):
        for scenario, expected, count in (
            ("unknown", "unknown", 1), ("redirect", "unknown", 1), ("already-online", "online", 1),
        ):
            with self.subTest(scenario=scenario):
                self.assertEqual(len(self.run_guard(scenario, expected)), count)
        self.assertEqual(self.run_guard("success", "missing_credentials", "bad\naccount"), [])
        self.assertEqual(self.run_guard("success", "missing_credentials", profile="deleted_account"), [])

    def test_single_account_from_older_version_still_works(self):
        requests = self.run_guard("success", "online")
        self.assertEqual(requests[3][1][1:11], LOGIN_FIELDS)

    def test_manual_probe_reports_online_account_with_no_credentials(self):
        requests = self.run_guard("already-online", "online", username="", probe=True)
        self.assertEqual([path for path, _ in requests], ["/drcom/chkstatus"])

    def test_unsupported_login_method_does_not_submit(self):
        requests = self.run_guard("md5", "unsupported")
        self.assertNotIn("/drcom/login", [path for path, _ in requests])

    def test_login_reply_alone_is_not_success(self):
        requests = self.run_guard("unverified", "failed")
        self.assertEqual(sum(path == "/drcom/chkstatus" for path, _ in requests), 4)

    def test_manual_account_switch_serializes_and_pauses_guard(self):
        requests = self.run_guard("manual-switch", "online", profile="account_test")
        self.assertEqual([path for path, _ in requests], [
            "/drcom/chkstatus", "/drcom/chkstatus", "/drcom/logout", "/drcom/chkstatus",
            "/drcom/chkstatus", "/a79.htm", "/eportal/portal/page/loadConfig",
            "/drcom/login", "/drcom/chkstatus"
        ])
        self.assertEqual(requests[7][1][1:11], LOGIN_FIELDS)

    def test_logout_reply_alone_is_not_success(self):
        requests = self.run_guard("logout-unverified", "logout_failed")
        self.assertEqual(sum(path == "/drcom/chkstatus" for path, _ in requests), 4)


if __name__ == "__main__":
    unittest.main()
