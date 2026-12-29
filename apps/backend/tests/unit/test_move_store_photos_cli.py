import pytest

from scripts import move_store_photos as cli


def test_arguments():
    args = cli._args(["--store", "00000000-0000-0000-0000-000000000001", "--to", "r2", "--dry-run"])
    assert (str(args.store), args.target, args.dry_run, args.concurrency) == ("00000000-0000-0000-0000-000000000001", "r2", True, 4)


@pytest.mark.parametrize("argv", [["--to", "r2"], ["--store", "no-es-uuid", "--to", "r2"], ["--store", "00000000-0000-0000-0000-000000000001", "--to", "s3"]])
def test_bad_arguments_stop_before_touching_anything(argv):
    with pytest.raises(SystemExit):
        cli._args(argv)
