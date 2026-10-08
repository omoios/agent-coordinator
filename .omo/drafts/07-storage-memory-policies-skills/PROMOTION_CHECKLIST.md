# Promotion Checklist

Replace `docs/design/background-agent-platform/07-storage-memory-policies-skills/` with these files:

## Step 1: Backup old files (optional)
```
mv docs/design/background-agent-platform/07-storage-memory-policies-skills docs/design/background-agent-platform/07-storage-memory-policies-skills.bak
```

## Step 2: Copy new files
```
mkdir -p docs/design/background-agent-platform/07-storage-memory-policies-skills/subsystems/{01-virtual-filesystem,02-policy-engine,03-memory-system,04-skill-registry,05-artifact-store,06-storage-backends}

cp .sisyphus/drafts/07-storage-memory-policies-skills/README.md \
   docs/design/background-agent-platform/07-storage-memory-policies-skills/

for dir in 01-virtual-filesystem 02-policy-engine 03-memory-system 04-skill-registry 05-artifact-store 06-storage-backends; do
  cp .sisyphus/drafts/07-storage-memory-policies-skills/subsystems/$dir/design.md \
     docs/design/background-agent-platform/07-storage-memory-policies-skills/subsystems/$dir/
  cp .sisyphus/drafts/07-storage-memory-policies-skills/subsystems/$dir/examples.md \
     docs/design/background-agent-platform/07-storage-memory-policies-skills/subsystems/$dir/
done
```

## Step 3: Update MANIFEST.md
Add the new file paths to `docs/design/background-agent-platform/MANIFEST.md`.

## Step 4: Verify
```
find docs/design/background-agent-platform/07-storage-memory-policies-skills -type f | wc -l
# Should show: 16 (3 old + 13 new, or 13 if old was replaced)
```

## Step 5: Remove draft
```
rm .sisyphus/drafts/07-storage-memory-policies-skills/PROMOTION_CHECKLIST.md
```
