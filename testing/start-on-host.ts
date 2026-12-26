#!/usr/bin/env -S bun --no-env-file
import "./prepare-host";
import server from "./server";

Bun.serve({ ...server, hostname: "127.0.0.1" });
