"""Runs inside a disposable TCCLI environment with networking disabled."""
import json
import socket
import sys
from pathlib import Path


def offline(*args, **kwargs):
    raise RuntimeError("Network disabled in test")


socket.socket.connect = offline
socket.socket.connect_ex = offline
socket.create_connection = offline
socket.getaddrinfo = offline

from tencentcloud.common.abstract_client import AbstractClient
from requests import Response
from tccli.main import main

name_path = Path.home() / "fake-name"


def fake(self, action, args, *a, **kwargs):
    data = {"RequestId": "fixture"}
    if action == "GetCallerIdentity":
        data.update(AccountId="123456789012", Type="User", UserId="private-user")
    elif action == "DescribeRegions":
        data.update(RegionSet=[{"Region": "ap-shanghai", "RegionState": "AVAILABLE"}])
    elif action == "SearchLog":
        assert args["UseNewAnalysis"] is False and args["SamplingRate"] == 1
        assert args["QueryString"] == "level:ERROR | SELECT count(*) AS matched"
        assert args["QuerySyntax"] == 1 and args["To"] - args["From"] == 900000
        data.update(Analysis=True, SamplingRate=1.0,
                    AnalysisResults=[{"Data": [{"Key": "matched", "Value": "31"}]}])
    elif action == "DescribeInstances" and args.get("InstanceIds"):
        assert args["InstanceIds"] == ["ins-12345678"]
        data.update(InstanceSet=[{"InstanceId": "ins-12345678",
                    "InstanceName": name_path.read_text() if name_path.exists() else "old"}])
    elif action == "ModifyInstancesAttribute":
        assert args["InstanceIds"] == ["ins-12345678"]
        assert args["InstanceName"] == "demo-new"
        assert not name_path.exists()
        name_path.write_text(args["InstanceName"])
    else:
        assert action.startswith("Describe") and args["Limit"] == ("1" if action == "DescribeVpcs" else 1)
        data.update(TotalCount=5)
    response = Response()
    response.status_code = 200
    response._content = json.dumps({"Response": data}).encode()
    return response


AbstractClient._call = fake
sys.exit(main())
