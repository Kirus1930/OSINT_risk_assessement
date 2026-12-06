""" Sherlock Module

This module contains the main logic to search for usernames at social networks.
"""

from importlib.metadata import version as pkg_version, PackageNotFoundError
import pathlib

try:
    import tomli
except ModuleNotFoundError:
    try:
        import tomllib as tomli
    except ModuleNotFoundError as exc:
        raise ModuleNotFoundError(
            "Sherlock requires 'tomli' on Python 3.10 and older. "
            "Install project dependencies with: python -m pip install -r requirements-web.txt"
        ) from exc


def get_version() -> str:
    """Fetch the version number of the installed package."""
    try:
        return pkg_version("sherlock_project")
    except PackageNotFoundError:
        pyproject_path: pathlib.Path = pathlib.Path(__file__).resolve().parent.parent / "pyproject.toml"
        with pyproject_path.open("rb") as f:
            pyproject_data = tomli.load(f)
        return pyproject_data["tool"]["poetry"]["version"]

# This variable is only used to check for ImportErrors induced by users running as script rather than as module or package
import_error_test_var = None

__shortname__   = "Sherlock"
__longname__    = "Sherlock: Find Usernames Across Social Networks"
__version__     = get_version()

forge_api_latest_release = "https://api.github.com/repos/sherlock-project/sherlock/releases/latest"
