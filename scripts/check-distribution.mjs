import { readFileSync } from "node:fs";
import { basename } from "node:path";

// Never log a match. Build logs can be public.
const patterns = [
  /[a-z0-9_.%+-]{1,64}@(?:[a-z0-9-]{1,63}\.)+[a-z]{2,24}\b/i,
  /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/,
  /(?:github_pat_[a-zA-Z0-9_]{60,}|gh[pousr]_[a-zA-Z0-9]{36})/,
];

const files = process.argv.slice(2);
if (!files.length) throw new Error("No distribution files to check");
for (const file of files) {
  const buffer = readFileSync(file);
  // Bound memory on large installers. Adjacent chunks overlap by more than an address.
  const chunk = 256 * 1024;
  for (let start = 0; start < buffer.length; start += chunk) {
    const part = buffer.subarray(start, start + chunk + 1024);
    for (const content of [part.toString("latin1"), part.toString("utf16le"), part.toString("utf16le", 1)]) {
      if (patterns.some((expression) => expression.test(content))) {
        throw new Error("Email address or credential marker in " + basename(file));
      }
    }
  }
}
console.log("PASS: no email addresses or credential markers detected in distribution files.");
