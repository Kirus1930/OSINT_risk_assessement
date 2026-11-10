"""JSON-адаптер, который запускает встроенный движок Sherlock, не записывая результаты на диск"""
from __future__ import annotations

import contextlib
import copy
import json
import sys
from pathlib import Path

from sherlock_project.notify import QueryNotify
from sherlock_project.result import QueryStatus
from sherlock_project.sherlock import sherlock
from sherlock_project.sites import SitesInformation


class QuietNotify(QueryNotify):
    def update(self, result):
        self.result = result


def run_search(usernames: list[str], timeout: float) -> dict:
    root = Path(__file__).resolve().parent
    manifest = root / "sherlock_project" / "resources" / "data.json"

    with contextlib.redirect_stdout(sys.stderr):
        sites = SitesInformation(data_file_path=str(manifest), honor_exclusions=True)
        sites.remove_nsfw_sites()

    base_site_data = {site.name: site.information for site in sites}
    found = []
    checked_total = 0
    status_counts = {status.value: 0 for status in QueryStatus}

    for username in usernames:
        site_data = copy.deepcopy(base_site_data)
        results = sherlock(
            username=username,
            site_data=site_data,
            query_notify=QuietNotify(),
            dump_response=False,
            proxy=None,
            timeout=timeout,
        )
        checked_total += len(results)

        for site_name, result in results.items():
            status_obj = result.get("status")
            status = status_obj.status.value if status_obj else "Unknown"
            status_counts[status] = status_counts.get(status, 0) + 1
            if status == QueryStatus.CLAIMED.value:
                found.append({
                    "username": username,
                    "siteName": site_name,
                    "url": result.get("url_user") or "",
                    "siteUrl": result.get("url_main") or "",
                    "status": status,
                    "httpStatus": result.get("http_status"),
                    "responseTime": getattr(status_obj, "query_time", None),
                })

    return {
        "found": found,
        "checkedTotal": checked_total,
        "statusCounts": status_counts,
        "siteCount": len(base_site_data),
    }


def main() -> int:
    try:
        payload = json.load(sys.stdin)
        usernames = payload.get("usernames", [])
        timeout = float(payload.get("timeout", 15))
        if not isinstance(usernames, list) or not usernames:
            raise ValueError("At least one username is required")
        if not 1 <= len(usernames) <= 5:
            raise ValueError("A maximum of five usernames can be checked at once")
        if not 1 <= timeout <= 60:
            raise ValueError("Timeout must be between 1 and 60 seconds")
        result = run_search(usernames, timeout)
        json.dump(result, sys.stdout, ensure_ascii=False)
        sys.stdout.write("\n")
        return 0
    except Exception as exc:
        json.dump({"error": str(exc)}, sys.stdout, ensure_ascii=False)
        sys.stdout.write("\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
