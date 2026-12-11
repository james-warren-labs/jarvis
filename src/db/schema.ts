import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export type ToolChip = {
  name: string;
  label: string;
  ok: boolean;
};

export type SourceLink = {
  title: string;
  uri: string;
};

/** A picture being rendered on the Stable Horde queue, resolved by polling. */
export type ImageJob = {
  jobId: string;
  name: string;
  prompt: string;
  size?: "square" | "portrait" | "landscape";
  /** "Queue position 512 · ~8 min" — refreshed as the queue moves. */
  detail?: string;
};

export type MessageMeta = {
  tools?: ToolChip[];
  sources?: SourceLink[];
  imageJobs?: ImageJob[];
  viaVoice?: boolean;
  hadImage?: boolean;
  hadAttachment?: boolean;
};

export const conversations = pgTable("conversations", {
  id: uuid("id").defaultRandom().primaryKey(),
  title: text("title").notNull().default("New conversation"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const messages = pgTable(
  "messages",
  {
    id: serial("id").primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    role: text("role").notNull(), // "user" | "assistant"
    content: text("content").notNull(),
    meta: jsonb("meta").$type<MessageMeta>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("messages_conversation_idx").on(t.conversationId, t.createdAt)],
);

export const tasks = pgTable("tasks", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  done: boolean("done").notNull().default(false),
  priority: text("priority").notNull().default("medium"), // low | medium | high
  due: text("due"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
});

export const notes = pgTable("notes", {
  id: serial("id").primaryKey(),
  title: text("title").notNull().default("Untitled"),
  content: text("content").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const memories = pgTable("memories", {
  id: serial("id").primaryKey(),
  fact: text("fact").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const timers = pgTable("timers", {
  id: uuid("id").defaultRandom().primaryKey(),
  label: text("label").notNull().default("Timer"),
  seconds: integer("seconds").notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
