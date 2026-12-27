"use client";

import { useState } from "react";
import { ALLERGENS, CITIES, DIETS, type City, type Diet } from "@/lib/constants";
import type { ClientProfile } from "./AuthPanel";

export function ProfileDrawer({
  profile,
  onSaved,
  onClose,
}: {
  profile: ClientProfile;
  onSaved: (next: ClientProfile) => void;
  onClose: () => void;
}) {
  const [address, setAddress] = useState(profile.address);
  const [city, setCity] = useState<City>(profile.city);
  const [diet, setDiet] = useState<Diet>(profile.diet);
  const [allergens, setAllergens] = useState<string[]>(profile.allergens);
  const [budget, setBudget] = useState(
    profile.default_budget != null ? String(profile.default_budget) : ""
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleAllergen(value: string) {
    setAllergens((prev) =>
      prev.includes(value) ? prev.filter((a) => a !== value) : [...prev, value]
    );
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          address,
          city,
          diet,
          allergens,
          default_budget: budget.trim() ? Number(budget) : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? "Could not update profile.");
        return;
      }
      onSaved(data.profile);
      onClose();
    } catch {
      setError("Network error while saving profile.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-stone-900">Your Profile</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-sm text-stone-500 hover:text-stone-900"
          >
            Close
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-700">City</label>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value as City)}
                className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-stone-700">Diet</label>
              <select
                value={diet}
                onChange={(e) => setDiet(e.target.value as Diet)}
                className="w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
              >
                {DIETS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700">
              Delivery Address
            </label>
            <input
              type="text"
              required
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-stone-700">
              Default Soft Budget (₹)
            </label>
            <input
              type="number"
              min={1}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              placeholder="Optional"
              className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-stone-700">Allergens</span>
            <div className="flex flex-wrap gap-1.5">
              {[...ALLERGENS, "nuts"].map((a) => {
                const active = allergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => toggleAllergen(a)}
                    className={`rounded-full border px-2.5 py-1 text-xs ${
                      active
                        ? "border-amber-700 bg-amber-700 text-white"
                        : "border-stone-300 bg-stone-50 text-stone-700"
                    }`}
                  >
                    {a === "nuts" ? "nuts (both)" : a}
                  </button>
                );
              })}
            </div>
          </div>

          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-stone-300 px-4 py-2 text-sm text-stone-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-800 disabled:opacity-60"
            >
              {saving ? "Saving..." : "Save"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
