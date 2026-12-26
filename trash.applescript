on run argv
  set sourceFile to POSIX file (item 1 of argv)
  tell application "Finder"
    set trashedFile to delete sourceFile
    return POSIX path of (trashedFile as alias)
  end tell
end run
