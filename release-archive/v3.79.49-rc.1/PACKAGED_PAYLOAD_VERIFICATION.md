# Packaged payload verification — 3.79.49-rc.1

- The standalone executable was built and exercised against an isolated G9 database copy:
  29,123,799 bytes, SHA-256
  `5D6B70A7A7BA2B3EC9F33E2D4137B165AB345D7A4F9CD12BD83F428B9AA4D08F`.
- The NSIS installer was produced by `build.ps1`:
  44,457,756 bytes, SHA-256
  `A5359E029C3D7922874F125CADA2096F0288BED3A86432B3606FA0C32E3004E9`.
- **Installer execution / extraction was NOT RUN.** No disposable Windows environment was available
  in this closeout; the installer is unsigned and has not been installed. The installed-production
  path remains unverified.
- The packaged installer's internal payload hash is therefore not independently extracted here.
  The standalone executable hash above is the binary that was actually exercised.
- No production database, profile, settings, credential, backup or managed Notebook file was
  modified by this verification.
