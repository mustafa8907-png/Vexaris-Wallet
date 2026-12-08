import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface Contact {
  id: string;
  name: string;
  address: string;
}

interface ContactState {
  contacts: Contact[];
  add: (name: string, address: string) => boolean;
  remove: (id: string) => void;
}

const norm = (address: string) => address.trim().toLowerCase();

export const useContactStore = create<ContactState>()(
  persist(
    (set, get) => ({
      contacts: [],

      add: (name, address) => {
        const trimmedName = name.trim();
        const trimmedAddress = address.trim();
        if (trimmedName.length < 1 || trimmedAddress.length < 8) return false;
        if (findContact(trimmedAddress)) return false;
        set({
          contacts: [
            ...get().contacts,
            { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: trimmedName, address: trimmedAddress },
          ],
        });
        return true;
      },

      remove: (id) => set({ contacts: get().contacts.filter((c) => c.id !== id) }),
    }),
    { name: "vexaris-contacts", version: 1 },
  ),
);

export function findContact(address: string): Contact | undefined {
  const target = norm(address);
  if (!target) return undefined;
  return useContactStore.getState().contacts.find((c) => norm(c.address) === target);
}

export function contactLabel(address: string): string | undefined {
  return findContact(address)?.name;
}
