// The throwaway isolation boundary. Locally this is Docker; in the control plane
// the same role is Modal. Keep this interface (create / run / destroy) narrow —
// it's the seam that a real SandboxProvider adapter (Slice 7) would implement.
//
// The repo is COPIED into the container, never bind-mounted, so install/build
// commands can't mutate the host checkout. This is genuinely disposable.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";

const exec = promisify(execFile);
const OUTPUT_LIMIT = 16 * 1024 * 1024; // bytes; big enough for noisy installs

export type ExecResult = {
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
};

export class DockerSandbox {
  private constructor(private readonly containerName: string) {}

  static async create(baseImage: string, repoPath: string): Promise<DockerSandbox> {
    const name = `env-autodiscovery-${randomUUID().slice(0, 8)}`;
    // NOTE: network is left ON so installs can resolve. A hardened version would
    // honour the profile's network_policy_json via --network + an egress proxy.
    await exec("docker", [
      "run", "-d", "--name", name,
      "-w", "/workspace",
      baseImage, "sleep", "infinity",
    ]);
    await exec("docker", ["cp", `${repoPath}/.`, `${name}:/workspace`]);
    return new DockerSandbox(name);
  }

  async run(command: string): Promise<ExecResult> {
    try {
      const { stdout, stderr } = await exec(
        "docker",
        ["exec", this.containerName, "sh", "-lc", command],
        { maxBuffer: OUTPUT_LIMIT },
      );
      return { command, exitCode: 0, stdout, stderr };
    } catch (error) {
      const e = error as { code?: number; stdout?: string; stderr?: string };
      return {
        command,
        exitCode: typeof e.code === "number" ? e.code : 1,
        stdout: e.stdout ?? "",
        stderr: e.stderr ?? String(error),
      };
    }
  }

  async destroy(): Promise<void> {
    await exec("docker", ["rm", "-f", this.containerName]).catch(() => {});
  }
}
