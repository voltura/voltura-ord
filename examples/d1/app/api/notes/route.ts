import { desc } from "drizzle-orm";
import { getDb } from "../../../../../db";
import { notes } from "../../../db/schema";

function toRouteErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : "Unexpected error";
  const detail =
    error instanceof Error && error.cause instanceof Error ? error.cause.message : "";
  const combined = `${message}\n${detail}`;

  if (/no such table:\s*notes\b/i.test(combined)) {
    return "The notes table is unavailable. Generate the migration locally with `npm run db:generate`, then deploy so the platform can apply the generated SQL to the real D1 database.";
  }

  return "Could not access the notes database.";
}

export async function GET() {
  try {
    const db = getDb();
    const rows = await db
      .select()
      .from(notes)
      .orderBy(desc(notes.createdAt), desc(notes.id))
      .limit(20);

    return Response.json({ notes: rows });
  } catch (error) {
    return Response.json(
      { error: toRouteErrorMessage(error) },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  let payload;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "Expected a JSON object" }, { status: 400 });
  }
  if (!payload || typeof payload !== "object" || !("title" in payload) || typeof payload.title !== "string") {
    return Response.json({ error: "Expected a text title and optional text content" }, { status: 400 });
  }
  const title = payload.title.trim();
  const rawContent = "content" in payload ? payload.content : null;
  if (rawContent != null && typeof rawContent !== "string") {
    return Response.json({ error: "content must be text" }, { status: 400 });
  }
  const content = rawContent?.trim() ?? "";
  if (!title) {
    return Response.json({ error: "title is required" }, { status: 400 });
  }
  try {
    const db = getDb();
    const [note] = await db.insert(notes).values({ title, content }).returning();
    return Response.json({ note }, { status: 201 });
  } catch (error) {
    return Response.json(
      { error: toRouteErrorMessage(error) },
      { status: 500 }
    );
  }
}
