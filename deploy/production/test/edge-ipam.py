#!/usr/bin/env python3
"""Exercise production IPAM and startup dependencies with inert local containers."""
import copy
import ipaddress
import json
import os
from pathlib import Path
import subprocess
import tempfile
import uuid

ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / "deploy/production/compose.yaml"
LIVE = BASE.with_name("compose.live-activation.yaml")
PROXY = ipaddress.ip_address("172.30.73.2")
POOL = ipaddress.ip_network("172.30.73.8/29")
SUBNET = ipaddress.ip_network("172.30.73.0/28")
IMAGES = {
    "api": "sha256:529b434f461cc6dc09114981ba4946ca7880345a0f79efebecc8dffc37f914ca",
    "proxy": "sha256:f91abbaef87b8e725502e84e589ee4fa4abd7cbc0eca5d5f2c7222f19fa862f7",
    "db": "sha256:f7eed64d09d052b05ec1e4b04c1553753a035b5d37d5b6617b464fe43320c5b0",
}
ENV = {
    **os.environ,
    "FG_APP_IMAGE": IMAGES["api"],
    "FG_PROXY_IMAGE": IMAGES["proxy"],
}


def docker(*args, check=True):
    result = subprocess.run(["docker", *args], capture_output=True, text=True, env=ENV, timeout=60)
    if check and result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result


def compose_model(*files):
    flags = [option for file in files for option in ("-f", str(file))]
    return json.loads(docker("compose", *flags, "config", "--format", "json").stdout)


def fixture(model):
    services = {}
    for name, source in model["services"].items():
        service = {key: copy.deepcopy(source[key]) for key in ("networks", "depends_on") if key in source}
        services[name] = {
            **service,
            "image": IMAGES[name],
            "entrypoint": ["/bin/sleep"],
            "command": ["300"],
            "healthcheck": {"test": ["CMD", "/bin/true"], "interval": "1s", "timeout": "1s"},
            "environment": {"AWS_EC2_METADATA_DISABLED": "true"},
        }
    networks = {
        name: {"driver": "bridge", "internal": source.get("internal", False), "ipam": source["ipam"]}
        for name, source in model["networks"].items()
    }
    return {"services": services, "networks": networks}


def endpoint(container, network):
    fields = json.loads(docker("inspect", container).stdout)[0]["NetworkSettings"]["Networks"]
    return ipaddress.ip_address(fields[network]["IPAddress"]), fields


def exercise(model, case, collision=False):
    project = "fgipam-" + uuid.uuid4().hex[:10]
    edge = project + "_edge"
    data = project + "_data"
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "compose.json"
        path.write_text(json.dumps(fixture(model)))

        def compose(*args, check=True):
            return docker("compose", "-p", project, "-f", str(path), *args, check=check)

        def cid(service):
            return compose("ps", "-a", "-q", service).stdout.strip()

        def start(*services, check=True):
            return compose("up", "-d", "--wait", "--wait-timeout", "20", "--no-build", "--pull", "never", *services, check=check)

        try:
            start("api")
            db = cid("db")
            api = cid("api")
            dynamic, api_networks = endpoint(api, edge)
            edge_network = json.loads(docker("network", "inspect", edge).stdout)[0]
            edge_id = edge_network["Id"]
            edge_config = edge_network["IPAM"]["Config"][0]
            gateway = ipaddress.ip_address(api_networks[edge]["Gateway"])
            assert gateway in SUBNET and gateway != PROXY and gateway != dynamic, gateway
            assert set(api_networks) == {edge, data}
            assert endpoint(db, data)[1].keys() == {data}
            if collision:
                assert dynamic == PROXY, dynamic
                failed = start("proxy", check=False)
                assert failed.returncode and "Address already in use" in failed.stderr, failed.stderr
                print("PASS former network: API dynamically receives .2 and subsequent proxy startup collides.")
                return
            assert edge_config["IPRange"] == str(POOL)
            assert dynamic in POOL and dynamic != PROXY, dynamic
            start("proxy")
            proxy = cid("proxy")
            static, proxy_networks = endpoint(proxy, edge)
            assert static == PROXY and set(proxy_networks) == {edge}
            print(f"PASS {case} API-first startup: gateway {gateway}, API {dynamic}, then proxy {static}; data bridge isolated from proxy.")
            docker("stop", proxy)
            docker("start", proxy)
            assert endpoint(proxy, edge)[0] == PROXY
            docker("rm", "-f", api, proxy)
            start("proxy")
            assert cid("db") == db and cid("api") != api and cid("proxy") != proxy
            dynamic, _ = endpoint(cid("api"), edge)
            assert dynamic in POOL and dynamic != PROXY
            assert endpoint(cid("proxy"), edge)[0] == PROXY
            print(f"PASS {case} proxy restart and ordered recreation: API {dynamic}, proxy {PROXY}, same database.")

            docker("rm", "-f", cid("api"), cid("proxy"))
            docker("network", "rm", edge)
            compose("up", "--no-start", "--no-deps", "--no-recreate", "--no-build", "--pull", "never", "proxy")
            assert docker("inspect", "-f", "{{.State.Status}}", cid("proxy")).stdout.strip() == "created"
            restored = json.loads(docker("network", "inspect", edge).stdout)[0]
            assert restored["IPAM"]["Config"][0]["IPRange"] == str(POOL)
            assert restored["Id"] != edge_id and not restored["Containers"]
            assert cid("db") == db and not cid("api")
            start("proxy")
            assert cid("db") == db and endpoint(cid("proxy"), edge)[0] == PROXY
            assert endpoint(cid("api"), edge)[0] in POOL
            print(f"PASS {case} re-create only the edge, with proxy stopped until ordered activation.")
        finally:
            ids = docker("ps", "-aq", "--filter", f"label=com.docker.compose.project={project}").stdout.split()
            if ids:
                docker("rm", "-f", *ids)
            networks = docker("network", "ls", "-q", "--filter", f"label=com.docker.compose.project={project}").stdout.split()
            if networks:
                docker("network", "rm", *networks)


def main():
    print(docker("version", "--format", "Local Engine {{.Server.Version}}").stdout.strip())
    print(docker("compose", "version").stdout.strip())
    assert POOL.subnet_of(SUBNET) and PROXY in SUBNET and PROXY not in POOL
    assert len(list(POOL.hosts())) >= 2
    base, live = compose_model(BASE), compose_model(BASE, LIVE)
    for model in (base, live):
        assert model["networks"]["edge"]["driver_opts"]["com.docker.network.bridge.name"] == "br-fg-edge"
        assert model["networks"]["data"]["internal"] is True
        assert model["services"]["api"]["environment"]["HOSTED_PROXY_IP"] == str(PROXY)
        assert model["services"]["proxy"]["networks"]["edge"]["ipv4_address"] == str(PROXY)
        assert model["services"]["proxy"]["depends_on"]["api"]["condition"] == "service_healthy"
        assert model["networks"]["edge"]["ipam"]["config"] == [{"subnet": str(SUBNET), "ip_range": str(POOL)}]
    former = copy.deepcopy(base)
    del former["networks"]["edge"]["ipam"]["config"][0]["ip_range"]
    exercise(former, "former", collision=True)
    exercise(base, "base")
    exercise(live, "live overlay network model (inert, no provider)")


if __name__ == "__main__":
    main()
