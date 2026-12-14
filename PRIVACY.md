# Privacy model

Forensic Web Recorder is local-first. It does not upload session data by default. A case can contain URLs, query strings, cookies, page content, console text, clipboard metadata, screenshots, PDFs, downloads, and browser network details.

The normal mode redacts likely secrets from form and keyboard events and stores hashes and lengths. A future full-evidence mode may store sensitive values encrypted in the case package. Investigators must obtain authorization before enabling it and must protect the resulting case files.

The application should use a fresh, isolated browser partition for each case. It should not reuse the user's normal browser cookies, history, saved passwords, extensions, or cache. Case folders should be access-controlled and retained according to the organization's evidence policy.

Real customer captures must never be committed to GitHub. Public examples should use synthetic domains, dummy credentials, sanitized HTML, and deliberately generated test pages.
