# Threat model

## In scope

The tool protects the integrity and usability of browser-owned forensic evidence: navigation, redirects, tabs, frames, pages, resources, console messages, browser interactions, clipboard API activity, WebSockets, downloads, screenshots, DOM snapshots, and available browser-network telemetry.

## Out of scope

The prototype does not analyze malware execution, monitor child processes, inspect kernel activity, capture native applications, or guarantee visibility into traffic that bypasses Chromium. It is not a complete endpoint sandbox.

## Main risks

Captured evidence may contain credentials, tokens, personal data, private documents, sensitive URLs, and malware samples. A malicious page may also attempt denial of service, excessive memory use, browser crashes, or misleading visual content. Use a disposable or policy-approved VM and retain case packages in controlled storage.

## Mitigations

Use a fresh browser partition for each case, deny browser permissions by default, redact likely secret values, hash artifacts, write an explicit limitations section, avoid automatic uploads, and provide a Finish confirmation. Production should add encrypted sensitive artifacts, signed manifests, bounded response-body sizes, disk quotas, and a read-only evidence export mode.

## Evidence integrity

The event schema should be append-only during a session. Each artifact receives a SHA-256 hash. The manifest records profile, tool version, timestamps, event count, artifact list, and limitations. Production should add a signed manifest and custody log.
