import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface DeviceTls {
  cert: Uint8Array;
  key: Uint8Array;
  profile?: string;
  fingerprint?: string;
  name?: string;
}

function profileFor(root: Buffer, name: string) {
  const id = crypto.randomUUID();
  const certificateId = crypto.randomUUID();

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>PayloadType</key><string>Configuration</string>
<key>PayloadVersion</key><integer>1</integer>
<key>PayloadIdentifier</key><string>local.notebook.${id}</string>
<key>PayloadUUID</key><string>${id}</string>
<key>PayloadDisplayName</key><string>${name}</string>
<key>PayloadDescription</key><string>Temporary HTTPS for the private Notebook iPad test. Remove this profile after the session.</string>
<key>PayloadContent</key><array><dict>
<key>PayloadType</key><string>com.apple.security.root</string>
<key>PayloadVersion</key><integer>1</integer>
<key>PayloadIdentifier</key><string>local.notebook.${certificateId}</string>
<key>PayloadUUID</key><string>${certificateId}</string>
<key>PayloadDisplayName</key><string>${name}</string>
<key>PayloadCertificateFileName</key><string>notebook-ipad.cer</string>
<key>PayloadContent</key><data>${root.toString("base64")}</data>
</dict></array></dict></plist>`;
}

export function temporaryDeviceTls(address: string): DeviceTls {
  const directory = mkdtempSync(join(tmpdir(), "notebook-device-"));
  const name = `Notebook iPad ${crypto.randomUUID().slice(0, 8)}`;

  function openssl(...args: string[]) {
    const result = Bun.spawnSync(["openssl", ...args], { cwd: directory });

    if (result.exitCode !== 0) {
      throw new Error(result.stderr.toString());
    }
  }

  try {
    chmodSync(directory, 0o700);
    writeFileSync(
      join(directory, "openssl.cnf"),
      `[req]
prompt=no
distinguished_name=subject
[subject]
CN=${name}
[root]
basicConstraints=critical,CA:true,pathlen:0
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
nameConstraints=critical,permitted;IP:${address}/255.255.255.255
[leaf]
basicConstraints=critical,CA:false
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=IP:${address}
subjectKeyIdentifier=hash
authorityKeyIdentifier=keyid
`,
    );
    openssl(
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-sha256",
      "-days",
      "2",
      "-keyout",
      "root.key",
      "-out",
      "root.pem",
      "-config",
      "openssl.cnf",
      "-extensions",
      "root",
    );
    openssl(
      "req",
      "-new",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-sha256",
      "-keyout",
      "server.key",
      "-out",
      "server.csr",
      "-subj",
      `/CN=${address}`,
      "-config",
      "openssl.cnf",
    );
    openssl(
      "x509",
      "-req",
      "-sha256",
      "-days",
      "1",
      "-in",
      "server.csr",
      "-CA",
      "root.pem",
      "-CAkey",
      "root.key",
      "-CAcreateserial",
      "-out",
      "server.pem",
      "-extfile",
      "openssl.cnf",
      "-extensions",
      "leaf",
    );
    openssl("x509", "-in", "root.pem", "-outform", "DER", "-out", "root.der");

    const root = readFileSync(join(directory, "root.der"));
    const fingerprint = new Bun.CryptoHasher("sha256").update(root).digest("hex");

    return {
      name,
      cert: readFileSync(join(directory, "server.pem")),
      key: readFileSync(join(directory, "server.key")),
      profile: profileFor(root, name),
      fingerprint,
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
