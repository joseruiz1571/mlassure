# Security Policy

## This repository is archived

mlassure is archived at v0.6.1 as a completed reference implementation. The
repository is read-only. No version is supported and no fixes will be
released, including security fixes.

If you reuse the code or the bundle format in `SPEC.md`, review it yourself
first and treat it as unmaintained. If you find a flaw in the format or the
verifier that others who reuse them should know about, the author can be
reached through the GitHub profile at https://github.com/joseruiz1571.

## Evidence bundles contain sensitive data

This is the single most important operational warning in the project, restated
verbatim from the README:

> **⚠️ Security note:** the bundle contains **raw retrieved evidence at rest** — IAM role documents, CloudTrail events, endpoint configuration — cited or not. Treat a bundle with the same access controls as the AWS account it describes. Bundle output paths (`out/`, `bundles/`) and key material (`*.key`) are gitignored; never commit either.

Do not attach a bundle to an issue, a pull request, or any public report.
Use redacted or synthetic evidence instead.
