import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { listFriends } from "@/lib/social";
import { RemoteStore } from "@/lib/data/remote";

type QueryResult = { data: unknown; error: { message: string } | null };
type State = {
  table: string;
  selects: string[];
  ors: string[];
  eqs: [string, unknown][];
  ins: [string, unknown[]][];
};
type Handler = (state: State) => QueryResult | Promise<QueryResult>;

function fakeDb(handlers: Record<string, Handler>) {
  const calls: { table: string; method: string; args: unknown[] }[] = [];
  const db = {
    from(table: string) {
      const state: State = { table, selects: [], ors: [], eqs: [], ins: [] };
      const builder = {
        select(cols: string) {
          state.selects.push(cols);
          calls.push({ table, method: "select", args: [cols] });
          return builder;
        },
        or(expr: string) {
          state.ors.push(expr);
          calls.push({ table, method: "or", args: [expr] });
          return builder;
        },
        eq(col: string, val: unknown) {
          state.eqs.push([col, val]);
          calls.push({ table, method: "eq", args: [col, val] });
          return builder;
        },
        in(col: string, vals: unknown[]) {
          state.ins.push([col, vals]);
          calls.push({ table, method: "in", args: [col, vals] });
          return builder;
        },
        then(onFulfilled: (value: QueryResult) => unknown, onRejected?: (reason: unknown) => unknown) {
          const handler = handlers[table];
          const result = handler ? handler(state) : { data: [], error: null };
          return Promise.resolve(result).then(onFulfilled, onRejected);
        },
      };
      return builder;
    },
  };
  return { db: db as unknown as SupabaseClient, calls };
}

describe("Consultas a Supabase sin respaldos heredados innecesarios", () => {
  it("listFriends no consulta user_a/user_b cuando la lista de amigos está vacía", async () => {
    const { db, calls } = fakeDb({ friendships: () => ({ data: [], error: null }) });
    expect(await listFriends(db, "me")).toEqual([]);
    expect(calls.filter((c) => c.method === "select").map((c) => c.args[0])).toEqual(["requester_id, addressee_id"]);
  });

  it("listFriends mantiene el respaldo antiguo solo si falla la consulta nueva", async () => {
    const { db } = fakeDb({
      friendships: (state) =>
        state.selects.includes("requester_id, addressee_id")
          ? { data: null, error: { message: "column friendships.requester_id does not exist" } }
          : { data: [{ user_a: "me", user_b: "friend-1" }], error: null },
      profiles: () => ({ data: [{ id: "friend-1", username: "friend" }], error: null }),
    });
    const friends = await listFriends(db, "me");
    expect(friends.map((f) => f.id)).toEqual(["friend-1"]);
  });

  it("loadLibrary no consulta profile_anime cuando la biblioteca está vacía", async () => {
    const { db, calls } = fakeDb({
      anime_library_entries: () => ({ data: [], error: null }),
      library_notes: () => ({ data: [], error: null }),
    });
    expect(await new RemoteStore(db, "me").loadLibrary()).toEqual([]);
    expect(calls.some((c) => c.table === "profile_anime")).toBe(false);
  });

  it("loadLibrary mantiene el respaldo de profile_anime si falla la tabla nueva", async () => {
    const { db } = fakeDb({
      anime_library_entries: () => ({ data: null, error: { message: "relation does not exist" } }),
      library_notes: () => ({ data: null, error: null }),
      profile_anime: () => ({ data: [{ anime_id: 21, status: "CURRENT", episodes_watched: 5, title: "One Piece" }], error: null }),
    });
    const entries = await new RemoteStore(db, "me").loadLibrary();
    expect(entries).toHaveLength(1);
    expect(entries[0].mediaId).toBe(21);
    expect(entries[0].progress).toBe(5);
  });
});
