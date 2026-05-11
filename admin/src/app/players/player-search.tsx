"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Input } from "@/components/ui/input";

export function PlayerSearch({ defaultValue }: { defaultValue?: string }) {
  const router = useRouter();
  const [value, setValue] = useState(defaultValue ?? "");

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const params = value ? `?q=${encodeURIComponent(value)}` : "";
    router.push(`/players${params}`);
  }

  return (
    <form onSubmit={handleSubmit} className="max-w-sm">
      <Input
        placeholder="Search by username..."
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
    </form>
  );
}
