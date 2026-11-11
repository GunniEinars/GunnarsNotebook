# Owner upgrade runbook — 3.79.44-rc.1

**Do not install without explicit owner authorization.** This package is prepared for review.

## Before installing

1. Confirm the installed version is **3.79.42-rc.1** and that the verified backup exists:
   `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.42-rc.1-20261110-191246`.
2. Close ONE ATLAS. Confirm no `gunnars-notebook.exe`, `file-tools.exe`, `WINWORD`,
   `EXCEL` or `POWERPNT` process started by the app remains.
3. Verify the installer:
   - 44,401,883 bytes
   - SHA-256 `405EF7AE705DE35C1774F856B9F774BEF33F228038C2EE39933C4810385B631C`
   - NotSigned (Windows will show an unknown publisher)

## Install (current-user NSIS)

Run `Gunnars Notebook_3.79.44-rc.1_x64-setup.exe` and choose the existing current-user location.
The installer is `currentUser`; it does not require elevation.

## First launch checks

1. The window opens as ONE ATLAS and the project list is intact.
2. Settings shows the expected provider (`openrouter` / `deepseek` / `deepseek-flash` by default on
   this machine) and the models are unchanged.
3. Existing projects and Notebook documents are present. Open one project and one document.
4. Ask Atlas: "Hvaða skjöl eru í verkefninu?" — it should list the project's documents.
5. Ask Atlas to inspect a PDF: "Skoðaðu PDF-teikninguna og segðu mér síðufjöldann." — the verified
   page count comes from the app, not the model.
6. Produce a small Word file: "Búðu til Word-skjal með stuttum inngangi og vistaðu í verkefninu."
   Confirm a `.docx` appears in the project Notebook and a Work Product revision is linked.
7. Confirm the generated file opens in Word and the source document is unchanged.

## What to do if something fails

- The application logs the failure; do not retry a rejected file write blindly.
- A refused file operation says "Nothing was changed." and creates no document row.
- If Office rendering is unavailable, a PPTX/DOCX is still structurally verified and the result
  says rendering was unavailable; it is not a silent success claim.
- If the app must be rolled back, follow `ROLLBACK.md`; the schema is unchanged (45).

## Not verified by the builder

Installer execution, fresh install and upgrade were **not run** (no disposable Windows
environment). These steps are the owner's first-execution verification.
