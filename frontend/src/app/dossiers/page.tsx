'use client';

import { ImfDossiersWorkspace } from '@/components/ImfDossiersDrawer';

export default function DossiersPage() {
  return (
    <main className="min-h-screen bg-[#07080B] text-zinc-100">
      <ImfDossiersWorkspace standalone />
    </main>
  );
}
