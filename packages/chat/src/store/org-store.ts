import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  getOrg,
  updateOrg,
  type MemberSummary,
  type OrganizationSummary,
  type TeamSummary,
} from "../lib/control-plane.js";

const DEMO_MODE = import.meta.env.VITE_CHAT_MODE !== "real";

export interface OrgStoreState {
  org: OrganizationSummary | null;
  members: MemberSummary[];
  teams: TeamSummary[];
  loading: boolean;
  error: string | null;
  fetchOrg: () => Promise<void>;
  saveOrg: (input: {
    name?: string;
    metadata?: Record<string, string>;
  }) => Promise<void>;
  clearError: () => void;
}

function getDemoOrg(): OrganizationSummary {
  return {
    id: "demo-org",
    name: "Automation Workz",
    slug: "automation-workz",
    logo: null,
    createdAt: new Date(0).toISOString(),
    metadata: { kind: "business", plan: "demo", region: "default" },
  };
}

function getDemoMembers(): MemberSummary[] {
  return [
    {
      id: "m1",
      userId: "u1",
      name: "Kevin Hill",
      email: "kevin@automationworkz.com",
      image: null,
      role: "owner",
      createdAt: new Date(0).toISOString(),
    },
    {
      id: "m2",
      userId: "u2",
      name: "Sarah Chen",
      email: "sarah@automationworkz.com",
      image: null,
      role: "admin",
      createdAt: new Date(0).toISOString(),
    },
    {
      id: "m3",
      userId: "u3",
      name: "Marcus Johnson",
      email: "marcus@automationworkz.com",
      image: null,
      role: "member",
      createdAt: new Date(0).toISOString(),
    },
  ];
}

export const useOrgStore = create<OrgStoreState>()(
  persist(
    (set) => ({
      org: DEMO_MODE ? getDemoOrg() : null,
      members: DEMO_MODE ? getDemoMembers() : [],
      teams: [],
      loading: false,
      error: null,

      async fetchOrg() {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            set({
              org: getDemoOrg(),
              members: getDemoMembers(),
              teams: [],
              loading: false,
            });
            return;
          }

          const detail = await getOrg();
          set({
            org: detail.organization,
            members: detail.members,
            teams: detail.teams,
            loading: false,
          });
        } catch (error) {
          set({
            loading: false,
            error:
              error instanceof Error
                ? error.message
                : "Could not load organization",
          });
        }
      },

      async saveOrg(input) {
        set({ loading: true, error: null });
        try {
          if (DEMO_MODE) {
            set((state) => ({
              org: state.org
                ? {
                    ...state.org,
                    name: input.name ?? state.org.name,
                    metadata: input.metadata
                      ? { ...(state.org.metadata ?? {}), ...input.metadata }
                      : state.org.metadata,
                  }
                : state.org,
              loading: false,
            }));
            return;
          }

          const { organization } = await updateOrg(input);
          set({ org: organization, loading: false });
        } catch (error) {
          set({
            loading: false,
            error:
              error instanceof Error
                ? error.message
                : "Could not update organization",
          });
        }
      },

      clearError() {
        set({ error: null });
      },
    }),
    {
      name: "ac-org",
      version: 1,
      partialize: (state) => ({
        org: state.org,
        members: state.members,
        teams: state.teams,
      }),
    },
  ),
);
