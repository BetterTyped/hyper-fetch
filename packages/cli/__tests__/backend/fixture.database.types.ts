// What `supabase gen types typescript --schema codegen` (Supabase CLI 3.6.0) writes for `fixture.sql`. The backend
// spec checks that the `postgres` reader prints the same types. Regenerate it after changing the fixture:
// npx supabase@3.6.0 gen types typescript --db-url postgresql://postgres:postgres@localhost:54390/postgres --schema codegen

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  codegen: {
    Tables: {
      by_uuid: {
        Row: {
          id: string;
          name: string;
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          name: string;
        };
        Update: {
          id?: string;
          name?: string;
        };
        Relationships: [];
      };
      json_key: {
        Row: {
          doc: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          doc: NonNullable<Json>;
        };
        Update: {
          doc?: NonNullable<Json>;
        };
        Relationships: [];
      };
      kitchen: {
        Row: {
          addr: unknown;
          big: number;
          bin: string | null;
          body: string | null;
          ch: string | null;
          contact: string | null;
          created_at: string;
          day: string | null;
          dbl: number | null;
          flag: boolean;
          id: number;
          ival: string | null;
          meta: Json | null;
          "Mixed Case": string | null;
          oid_col: unknown;
          price: number | null;
          pt: unknown;
          raw: NonNullable<Json>;
          real_n: number | null;
          scores: number[] | null;
          small: number | null;
          status: Database["codegen"]["Enums"]["post_status"];
          statuses: Database["codegen"]["Enums"]["post_status"][] | null;
          t: string | null;
          tags: string[];
          title: string;
          title_upper: string | null;
          ts: string | null;
          ttz: string | null;
          uid: string;
          vc: string | null;
        };
        ComputedFields: never;
        Insert: {
          addr?: unknown;
          big: number;
          bin?: string | null;
          body?: string | null;
          ch?: string | null;
          contact?: string | null;
          created_at?: string;
          day?: string | null;
          dbl?: number | null;
          flag?: boolean;
          id?: never;
          ival?: string | null;
          meta?: Json | null;
          "Mixed Case"?: string | null;
          oid_col?: unknown;
          price?: number | null;
          pt?: unknown;
          raw?: NonNullable<Json>;
          real_n?: number | null;
          scores?: number[] | null;
          small?: number | null;
          status?: Database["codegen"]["Enums"]["post_status"];
          statuses?: Database["codegen"]["Enums"]["post_status"][] | null;
          t?: string | null;
          tags?: string[];
          title: string;
          title_upper?: never;
          ts?: string | null;
          ttz?: string | null;
          uid?: string;
          vc?: string | null;
        };
        Update: {
          addr?: unknown;
          big?: number;
          bin?: string | null;
          body?: string | null;
          ch?: string | null;
          contact?: string | null;
          created_at?: string;
          day?: string | null;
          dbl?: number | null;
          flag?: boolean;
          id?: never;
          ival?: string | null;
          meta?: Json | null;
          "Mixed Case"?: string | null;
          oid_col?: unknown;
          price?: number | null;
          pt?: unknown;
          raw?: NonNullable<Json>;
          real_n?: number | null;
          scores?: number[] | null;
          small?: number | null;
          status?: Database["codegen"]["Enums"]["post_status"];
          statuses?: Database["codegen"]["Enums"]["post_status"][] | null;
          t?: string | null;
          tags?: string[];
          title?: string;
          title_upper?: never;
          ts?: string | null;
          ttz?: string | null;
          uid?: string;
          vc?: string | null;
        };
        Relationships: [];
      };
      no_key: {
        Row: {
          a: number | null;
          b: string | null;
        };
        ComputedFields: never;
        Insert: {
          a?: number | null;
          b?: string | null;
        };
        Update: {
          a?: number | null;
          b?: string | null;
        };
        Relationships: [];
      };
      pair: {
        Row: {
          left_id: number;
          right_id: number;
        };
        ComputedFields: never;
        Insert: {
          left_id: number;
          right_id: number;
        };
        Update: {
          left_id?: number;
          right_id?: number;
        };
        Relationships: [];
      };
      serials: {
        Row: {
          id: number;
          label: string;
        };
        ComputedFields: never;
        Insert: {
          id?: number;
          label?: string;
        };
        Update: {
          id?: number;
          label?: string;
        };
        Relationships: [];
      };
      tasks: {
        Row: {
          id: number;
          priority: Database["codegen"]["Enums"]["priority"];
        };
        ComputedFields: never;
        Insert: {
          id: number;
          priority?: Database["codegen"]["Enums"]["priority"];
        };
        Update: {
          id?: number;
          priority?: Database["codegen"]["Enums"]["priority"];
        };
        Relationships: [];
      };
    };
    Views: {
      kitchen_titles: {
        Row: {
          id: number;
          title: string;
        };
        ComputedFields: never;
        Insert: {
          id?: number | null;
          title?: string | null;
        };
        Update: {
          id?: number | null;
          title?: string | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      [_ in never]: never;
    };
    Enums: {
      post_status: "draft" | "published" | "archived";
      priority: "low" | "high";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "codegen">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  codegen: {
    Enums: {
      post_status: ["draft", "published", "archived"],
      priority: ["low", "high"],
    },
  },
} as const;
