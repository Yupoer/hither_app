#!/bin/bash
# opens each surface by itself, so no touch is needed
python3 - <<'P'
def after(path, anchor, extra):
    s = open(path).read(); assert s.count(anchor) == 1, (path, s.count(anchor)); open(path, 'w').write(s.replace(anchor, anchor + extra))
after('src/components/DestinationReorderList.tsx', '  const [colorPickerDay, setColorPickerDay] = useState<number | null>(null);\n', '  React.useEffect(() => { setTimeout(() => setColorPickerDay(1), 2000); }, []);\n')
after('src/components/PremiumPresentation.tsx', '  const [redeemOpen, setRedeemOpen] = useState(false);\n', '  React.useEffect(() => { setTimeout(() => setRedeemOpen(true), 2000); }, []);\n')
P
