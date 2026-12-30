# Optional Windows launcher

Use this only if you want Zotero double-clicks to open a vault copy. The normal plugin does not need a launcher. Use one opening method per paper to avoid duplicate copies.

1. Put Reader.cs in a local folder outside your vault. Open PowerShell in that folder.
2. Compile the source with the Windows .NET Framework compiler.

    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /target:winexe /out:Reader.exe Reader.cs

3. In the same folder create vault.txt containing one absolute vault folder path, without quotes or a trailing slash. Use UTF-8. Use a unique vault name.
4. Enable Boann in that vault. In Zotero settings choose Reader.exe as the custom PDF reader. This changes the Zotero PDF handler on this computer. Windows file associations stay unchanged.

The launcher copies a PDF to the vault on first open and passes its display name and a local path identifier to Obsidian. It never writes to Zotero. Keep vault.txt private. To undo, switch Zotero back to its built-in reader.

If the launcher reports a missing or disabled plugin, open the vault listed in vault.txt and check **Settings → Community plugins**. Install Boann if missing, enable it, then open the attachment again. If another device restored the files while Obsidian was running, reload Obsidian so it can register the launcher link. Keep your existing PDF and note folders.
