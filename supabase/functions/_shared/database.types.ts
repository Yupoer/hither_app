// Auto-generated from supabase/migrations/ by supabase/scripts/gen-database-types.mjs.
// Regenerate via: node supabase/scripts/gen-database-types.mjs --pglite <pglite-dist-index.js>
// Do not edit by hand; CI enforces drift against migrations and `supabase gen types`.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  public: {
    Tables: {
      account_favorite_places: {
        Row: {
          address: string | null;
          created_at: string;
          id: string;
          lat_norm: number;
          latitude: number;
          lng_norm: number;
          longitude: number;
          title: string;
          title_norm: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          address?: string | null;
          created_at?: string;
          id?: string;
          lat_norm: number;
          latitude: number;
          lng_norm: number;
          longitude: number;
          title: string;
          title_norm: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          address?: string | null;
          created_at?: string;
          id?: string;
          lat_norm?: number;
          latitude?: number;
          lng_norm?: number;
          longitude?: number;
          title?: string;
          title_norm?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      account_import_quotas: {
        Row: {
          created_at: string;
          rate_window_count: number;
          rate_window_started_at: string;
          updated_at: string;
          used_count: number;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          rate_window_count?: number;
          rate_window_started_at?: string;
          updated_at?: string;
          used_count?: number;
          user_id: string;
        };
        Update: {
          created_at?: string;
          rate_window_count?: number;
          rate_window_started_at?: string;
          updated_at?: string;
          used_count?: number;
          user_id?: string;
        };
        Relationships: [];
      };
      activity_logs: {
        Row: {
          created_at: string;
          event: string;
          id: string;
          payload: Json | null;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          event: string;
          id?: string;
          payload?: Json | null;
          user_id: string;
        };
        Update: {
          created_at?: string;
          event?: string;
          id?: string;
          payload?: Json | null;
          user_id?: string;
        };
        Relationships: [];
      };
      commands: {
        Row: {
          core_delivery: boolean;
          created_at: string;
          destination_id: string | null;
          group_id: string;
          id: string;
          latitude: number | null;
          longitude: number | null;
          message: string | null;
          request_status: string | null;
          sender_id: string;
          target_user_id: string | null;
          type: string;
        };
        Insert: {
          core_delivery?: boolean;
          created_at?: string;
          destination_id?: string | null;
          group_id: string;
          id?: string;
          latitude?: number | null;
          longitude?: number | null;
          message?: string | null;
          request_status?: string | null;
          sender_id: string;
          target_user_id?: string | null;
          type: string;
        };
        Update: {
          core_delivery?: boolean;
          created_at?: string;
          destination_id?: string | null;
          group_id?: string;
          id?: string;
          latitude?: number | null;
          longitude?: number | null;
          message?: string | null;
          request_status?: string | null;
          sender_id?: string;
          target_user_id?: string | null;
          type?: string;
        };
        Relationships: [
          {
            foreignKeyName: "commands_destination_id_fkey";
            columns: ["destination_id"];
            isOneToOne: false;
            referencedRelation: "itinerary_items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "commands_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
        ];
      };
      coordination_requests: {
        Row: {
          applied_operation_id: string | null;
          created_at: string;
          created_by: string;
          deadline: string;
          default_outcome: string;
          group_id: string;
          id: string;
          options: Json;
          policy: string;
          resolution_source: string | null;
          resolved_at: string | null;
          resolved_by: string | null;
          resolved_outcome: string | null;
          status: string;
          subgroup_id: string | null;
          subject: string;
          subject_kind: string;
          updated_at: string;
        };
        Insert: {
          applied_operation_id?: string | null;
          created_at?: string;
          created_by: string;
          deadline: string;
          default_outcome: string;
          group_id: string;
          id?: string;
          options: Json;
          policy: string;
          resolution_source?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          resolved_outcome?: string | null;
          status?: string;
          subgroup_id?: string | null;
          subject: string;
          subject_kind: string;
          updated_at?: string;
        };
        Update: {
          applied_operation_id?: string | null;
          created_at?: string;
          created_by?: string;
          deadline?: string;
          default_outcome?: string;
          group_id?: string;
          id?: string;
          options?: Json;
          policy?: string;
          resolution_source?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          resolved_outcome?: string | null;
          status?: string;
          subgroup_id?: string | null;
          subject?: string;
          subject_kind?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "coordination_requests_applied_operation_id_fkey";
            columns: ["applied_operation_id"];
            isOneToOne: false;
            referencedRelation: "itinerary_operations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "coordination_requests_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "coordination_requests_subgroup_id_fkey";
            columns: ["subgroup_id"];
            isOneToOne: false;
            referencedRelation: "subgroups";
            referencedColumns: ["id"];
          },
        ];
      };
      coordination_responses: {
        Row: {
          id: string;
          option_id: string;
          request_id: string;
          responded_at: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          id?: string;
          option_id: string;
          request_id: string;
          responded_at?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          id?: string;
          option_id?: string;
          request_id?: string;
          responded_at?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "coordination_responses_request_id_fkey";
            columns: ["request_id"];
            isOneToOne: false;
            referencedRelation: "coordination_requests";
            referencedColumns: ["id"];
          },
        ];
      };
      coordination_scheduler_runs: {
        Row: {
          claimed_count: number;
          error_count: number;
          finished_at: string | null;
          id: string;
          last_error: string | null;
          resolved_count: number;
          started_at: string;
        };
        Insert: {
          claimed_count?: number;
          error_count?: number;
          finished_at?: string | null;
          id?: string;
          last_error?: string | null;
          resolved_count?: number;
          started_at?: string;
        };
        Update: {
          claimed_count?: number;
          error_count?: number;
          finished_at?: string | null;
          id?: string;
          last_error?: string | null;
          resolved_count?: number;
          started_at?: string;
        };
        Relationships: [];
      };
      core_destination_id_aliases: {
        Row: {
          canonical_destination_id: string;
          created_at: string;
          group_id: string;
          local_destination_id: string;
          operation_id: string | null;
        };
        Insert: {
          canonical_destination_id: string;
          created_at?: string;
          group_id: string;
          local_destination_id: string;
          operation_id?: string | null;
        };
        Update: {
          canonical_destination_id?: string;
          created_at?: string;
          group_id?: string;
          local_destination_id?: string;
          operation_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "core_destination_id_aliases_canonical_destination_id_fkey";
            columns: ["canonical_destination_id"];
            isOneToOne: false;
            referencedRelation: "itinerary_items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "core_destination_id_aliases_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "core_destination_id_aliases_operation_id_fkey";
            columns: ["operation_id"];
            isOneToOne: false;
            referencedRelation: "core_operations";
            referencedColumns: ["operation_id"];
          },
        ];
      };
      core_entity_versions: {
        Row: {
          entity_id: string;
          entity_type: string;
          entity_version: number;
          group_id: string;
          state: Json;
          updated_at: string;
        };
        Insert: {
          entity_id: string;
          entity_type: string;
          entity_version?: number;
          group_id: string;
          state?: Json;
          updated_at?: string;
        };
        Update: {
          entity_id?: string;
          entity_type?: string;
          entity_version?: number;
          group_id?: string;
          state?: Json;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "core_entity_versions_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
        ];
      };
      core_notification_outbox: {
        Row: {
          attempted_at: string | null;
          category: string;
          created_at: string;
          delivered_at: string | null;
          delivery_status: string;
          expires_at: string;
          group_id: string;
          id: string;
          operation_id: string;
          payload: Json;
          sender_id: string;
          target_role: string;
          target_user_id: string;
        };
        Insert: {
          attempted_at?: string | null;
          category: string;
          created_at?: string;
          delivered_at?: string | null;
          delivery_status?: string;
          expires_at: string;
          group_id: string;
          id?: string;
          operation_id: string;
          payload?: Json;
          sender_id: string;
          target_role: string;
          target_user_id: string;
        };
        Update: {
          attempted_at?: string | null;
          category?: string;
          created_at?: string;
          delivered_at?: string | null;
          delivery_status?: string;
          expires_at?: string;
          group_id?: string;
          id?: string;
          operation_id?: string;
          payload?: Json;
          sender_id?: string;
          target_role?: string;
          target_user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "core_notification_outbox_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "core_notification_outbox_operation_id_fkey";
            columns: ["operation_id"];
            isOneToOne: false;
            referencedRelation: "core_operations";
            referencedColumns: ["operation_id"];
          },
        ];
      };
      core_operations: {
        Row: {
          actor_id: string;
          base_entity_version: number;
          client_sequence: number | null;
          created_at: string;
          dependency_ids: string[];
          device_id: string | null;
          entity_id: string;
          entity_type: string;
          group_id: string;
          occurred_at: string | null;
          operation_id: string;
          operation_type: string;
          payload: Json;
          rebase_count: number;
          received_at: string;
          resolved_at: string | null;
          result_effects: Json | null;
          result_entity_version: number | null;
          result_state: Json | null;
          scope_key: string | null;
          session_id: string | null;
          status: string;
          terminal_reason: string | null;
        };
        Insert: {
          actor_id: string;
          base_entity_version: number;
          client_sequence?: number | null;
          created_at?: string;
          dependency_ids?: string[];
          device_id?: string | null;
          entity_id: string;
          entity_type: string;
          group_id: string;
          occurred_at?: string | null;
          operation_id: string;
          operation_type: string;
          payload?: Json;
          rebase_count?: number;
          received_at?: string;
          resolved_at?: string | null;
          result_effects?: Json | null;
          result_entity_version?: number | null;
          result_state?: Json | null;
          scope_key?: string | null;
          session_id?: string | null;
          status?: string;
          terminal_reason?: string | null;
        };
        Update: {
          actor_id?: string;
          base_entity_version?: number;
          client_sequence?: number | null;
          created_at?: string;
          dependency_ids?: string[];
          device_id?: string | null;
          entity_id?: string;
          entity_type?: string;
          group_id?: string;
          occurred_at?: string | null;
          operation_id?: string;
          operation_type?: string;
          payload?: Json;
          rebase_count?: number;
          received_at?: string;
          resolved_at?: string | null;
          result_effects?: Json | null;
          result_entity_version?: number | null;
          result_state?: Json | null;
          scope_key?: string | null;
          session_id?: string | null;
          status?: string;
          terminal_reason?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "core_operations_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
        ];
      };
      daily_accommodations: {
        Row: {
          address: string | null;
          created_at: string;
          created_by: string | null;
          group_id: string;
          id: string;
          latitude: number;
          longitude: number;
          source_destination_id: string | null;
          stay_date: string;
          title: string;
          updated_at: string;
        };
        Insert: {
          address?: string | null;
          created_at?: string;
          created_by?: string | null;
          group_id: string;
          id?: string;
          latitude: number;
          longitude: number;
          source_destination_id?: string | null;
          stay_date: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          address?: string | null;
          created_at?: string;
          created_by?: string | null;
          group_id?: string;
          id?: string;
          latitude?: number;
          longitude?: number;
          source_destination_id?: string | null;
          stay_date?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "daily_accommodations_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
        ];
      };
      daily_stay_coordinate_replacement_context: {
        Row: {
          backend_pid: number;
          destination_id: string;
          group_id: string;
          new_latitude: number | null;
          new_longitude: number | null;
          old_latitude: number | null;
          old_longitude: number | null;
          transaction_id: number;
        };
        Insert: {
          backend_pid: number;
          destination_id: string;
          group_id: string;
          new_latitude?: number | null;
          new_longitude?: number | null;
          old_latitude?: number | null;
          old_longitude?: number | null;
          transaction_id: number;
        };
        Update: {
          backend_pid?: number;
          destination_id?: string;
          group_id?: string;
          new_latitude?: number | null;
          new_longitude?: number | null;
          old_latitude?: number | null;
          old_longitude?: number | null;
          transaction_id?: number;
        };
        Relationships: [];
      };
      destination_arrivals: {
        Row: {
          arrived_at: string | null;
          corrected_at: string | null;
          corrected_by: string | null;
          correction_note: string | null;
          destination_id: string;
          group_id: string;
          id: string;
          marked_by: string;
          navigation_session_id: string | null;
          source: string;
          user_id: string;
        };
        Insert: {
          arrived_at?: string | null;
          corrected_at?: string | null;
          corrected_by?: string | null;
          correction_note?: string | null;
          destination_id: string;
          group_id: string;
          id?: string;
          marked_by: string;
          navigation_session_id?: string | null;
          source: string;
          user_id: string;
        };
        Update: {
          arrived_at?: string | null;
          corrected_at?: string | null;
          corrected_by?: string | null;
          correction_note?: string | null;
          destination_id?: string;
          group_id?: string;
          id?: string;
          marked_by?: string;
          navigation_session_id?: string | null;
          source?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "destination_arrivals_destination_id_fkey";
            columns: ["destination_id"];
            isOneToOne: false;
            referencedRelation: "itinerary_items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "destination_arrivals_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "destination_arrivals_navigation_session_id_fkey";
            columns: ["navigation_session_id"];
            isOneToOne: false;
            referencedRelation: "navigation_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      device_live_activity_tokens: {
        Row: {
          accent_hex: string | null;
          device_id: string;
          live_activities_enabled: boolean;
          push_to_start_token: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          accent_hex?: string | null;
          device_id: string;
          live_activities_enabled?: boolean;
          push_to_start_token?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          accent_hex?: string | null;
          device_id?: string;
          live_activities_enabled?: boolean;
          push_to_start_token?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      diagnostic_events: {
        Row: {
          created_at: string;
          diagnostic_session_id: string;
          event: string;
          id: string;
          navigation_session_id: string | null;
          occurred_at: string;
          payload: Json;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          diagnostic_session_id: string;
          event: string;
          id: string;
          navigation_session_id?: string | null;
          occurred_at: string;
          payload?: Json;
          user_id: string;
        };
        Update: {
          created_at?: string;
          diagnostic_session_id?: string;
          event?: string;
          id?: string;
          navigation_session_id?: string | null;
          occurred_at?: string;
          payload?: Json;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "diagnostic_events_diagnostic_session_id_fkey";
            columns: ["diagnostic_session_id"];
            isOneToOne: false;
            referencedRelation: "diagnostic_sessions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "diagnostic_events_navigation_session_id_fkey";
            columns: ["navigation_session_id"];
            isOneToOne: false;
            referencedRelation: "navigation_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      diagnostic_sessions: {
        Row: {
          app_version: string;
          build_number: string;
          created_at: string;
          device_id: string;
          ended_at: string | null;
          id: string;
          started_at: string;
          user_id: string;
        };
        Insert: {
          app_version: string;
          build_number: string;
          created_at?: string;
          device_id: string;
          ended_at?: string | null;
          id: string;
          started_at: string;
          user_id: string;
        };
        Update: {
          app_version?: string;
          build_number?: string;
          created_at?: string;
          device_id?: string;
          ended_at?: string | null;
          id?: string;
          started_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      feedback_reports: {
        Row: {
          context_tag: string;
          created_at: string;
          description: string;
          device: Json | null;
          id: string;
          screenshot_path: string | null;
          user_id: string;
        };
        Insert: {
          context_tag: string;
          created_at?: string;
          description: string;
          device?: Json | null;
          id?: string;
          screenshot_path?: string | null;
          user_id: string;
        };
        Update: {
          context_tag?: string;
          created_at?: string;
          description?: string;
          device?: Json | null;
          id?: string;
          screenshot_path?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      gather_point_requests: {
        Row: {
          created_at: string;
          group_id: string;
          id: string;
          items: Json;
          requester_id: string;
          reviewed_at: string | null;
          reviewed_by: string | null;
          status: string;
          subgroup_id: string | null;
        };
        Insert: {
          created_at?: string;
          group_id: string;
          id?: string;
          items: Json;
          requester_id: string;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: string;
          subgroup_id?: string | null;
        };
        Update: {
          created_at?: string;
          group_id?: string;
          id?: string;
          items?: Json;
          requester_id?: string;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: string;
          subgroup_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "gather_point_requests_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "gather_point_requests_subgroup_id_fkey";
            columns: ["subgroup_id"];
            isOneToOne: false;
            referencedRelation: "subgroups";
            referencedColumns: ["id"];
          },
        ];
      };
      google_maps_daily_usage: {
        Row: {
          action: string;
          count: number;
          day: string;
          user_id: string;
        };
        Insert: {
          action: string;
          count?: number;
          day: string;
          user_id: string;
        };
        Update: {
          action?: string;
          count?: number;
          day?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      group_alerts: {
        Row: {
          created_at: string;
          distance_m: number | null;
          group_id: string;
          id: string;
          kind: string;
          member_id: string;
          member_name: string;
          sender_id: string;
        };
        Insert: {
          created_at?: string;
          distance_m?: number | null;
          group_id: string;
          id?: string;
          kind?: string;
          member_id: string;
          member_name?: string;
          sender_id: string;
        };
        Update: {
          created_at?: string;
          distance_m?: number | null;
          group_id?: string;
          id?: string;
          kind?: string;
          member_id?: string;
          member_name?: string;
          sender_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "group_alerts_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
        ];
      };
      groups: {
        Row: {
          accommodation_auto_add: boolean;
          active_destination_id: string | null;
          avatar: string | null;
          avatar_color: string | null;
          created_at: string | null;
          created_by: string | null;
          departure_date: string | null;
          id: string;
          invite_code: string;
          journey_started_at: string | null;
          journey_status: string;
          manual_completion: boolean;
          name: string;
          straggler_alerts: boolean;
          straggler_threshold_m: number;
          trip_days: number | null;
        };
        Insert: {
          accommodation_auto_add?: boolean;
          active_destination_id?: string | null;
          avatar?: string | null;
          avatar_color?: string | null;
          created_at?: string | null;
          created_by?: string | null;
          departure_date?: string | null;
          id?: string;
          invite_code: string;
          journey_started_at?: string | null;
          journey_status?: string;
          manual_completion?: boolean;
          name: string;
          straggler_alerts?: boolean;
          straggler_threshold_m?: number;
          trip_days?: number | null;
        };
        Update: {
          accommodation_auto_add?: boolean;
          active_destination_id?: string | null;
          avatar?: string | null;
          avatar_color?: string | null;
          created_at?: string | null;
          created_by?: string | null;
          departure_date?: string | null;
          id?: string;
          invite_code?: string;
          journey_started_at?: string | null;
          journey_status?: string;
          manual_completion?: boolean;
          name?: string;
          straggler_alerts?: boolean;
          straggler_threshold_m?: number;
          trip_days?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "groups_active_destination_id_fkey";
            columns: ["active_destination_id"];
            isOneToOne: false;
            referencedRelation: "itinerary_items";
            referencedColumns: ["id"];
          },
        ];
      };
      itinerary_items: {
        Row: {
          address: string | null;
          closed_at: string | null;
          closed_by_session_id: string | null;
          created_at: string | null;
          created_by: string | null;
          day: number | null;
          description: string | null;
          emoji: string | null;
          group_id: string;
          id: string;
          kind: string;
          latitude: number | null;
          longitude: number | null;
          marker_color: string | null;
          meet_at: string | null;
          meet_due_pushed_at: string | null;
          meet_hold_pushed_at: string | null;
          meet_red_minutes: number;
          meet_schedule_consumed_at: string | null;
          meet_schedule_occurrence_id: string | null;
          meet_schedule_revision: number;
          meet_set_by: string | null;
          meet_warn_pushed_at: string | null;
          position: number;
          provider_place_id: string | null;
          stay_anchor: boolean;
          subgroup_id: string | null;
          title: string;
          type: string | null;
        };
        Insert: {
          address?: string | null;
          closed_at?: string | null;
          closed_by_session_id?: string | null;
          created_at?: string | null;
          created_by?: string | null;
          day?: number | null;
          description?: string | null;
          emoji?: string | null;
          group_id: string;
          id?: string;
          kind?: string;
          latitude?: number | null;
          longitude?: number | null;
          marker_color?: string | null;
          meet_at?: string | null;
          meet_due_pushed_at?: string | null;
          meet_hold_pushed_at?: string | null;
          meet_red_minutes?: number;
          meet_schedule_consumed_at?: string | null;
          meet_schedule_occurrence_id?: string | null;
          meet_schedule_revision?: number;
          meet_set_by?: string | null;
          meet_warn_pushed_at?: string | null;
          position: number;
          provider_place_id?: string | null;
          stay_anchor?: boolean;
          subgroup_id?: string | null;
          title: string;
          type?: string | null;
        };
        Update: {
          address?: string | null;
          closed_at?: string | null;
          closed_by_session_id?: string | null;
          created_at?: string | null;
          created_by?: string | null;
          day?: number | null;
          description?: string | null;
          emoji?: string | null;
          group_id?: string;
          id?: string;
          kind?: string;
          latitude?: number | null;
          longitude?: number | null;
          marker_color?: string | null;
          meet_at?: string | null;
          meet_due_pushed_at?: string | null;
          meet_hold_pushed_at?: string | null;
          meet_red_minutes?: number;
          meet_schedule_consumed_at?: string | null;
          meet_schedule_occurrence_id?: string | null;
          meet_schedule_revision?: number;
          meet_set_by?: string | null;
          meet_warn_pushed_at?: string | null;
          position?: number;
          provider_place_id?: string | null;
          stay_anchor?: boolean;
          subgroup_id?: string | null;
          title?: string;
          type?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "itinerary_items_closed_by_session_id_fkey";
            columns: ["closed_by_session_id"];
            isOneToOne: false;
            referencedRelation: "navigation_sessions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "itinerary_items_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "itinerary_items_subgroup_id_fkey";
            columns: ["subgroup_id"];
            isOneToOne: false;
            referencedRelation: "subgroups";
            referencedColumns: ["id"];
          },
        ];
      };
      itinerary_operations: {
        Row: {
          created_at: string;
          created_by: string | null;
          group_id: string;
          id: string;
          operation_type: string;
          payload: Json;
          source_request_id: string | null;
          subgroup_id: string | null;
          version: number;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          group_id: string;
          id?: string;
          operation_type: string;
          payload?: Json;
          source_request_id?: string | null;
          subgroup_id?: string | null;
          version: number;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          group_id?: string;
          id?: string;
          operation_type?: string;
          payload?: Json;
          source_request_id?: string | null;
          subgroup_id?: string | null;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "itinerary_operations_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "itinerary_operations_source_request_id_fkey";
            columns: ["source_request_id"];
            isOneToOne: false;
            referencedRelation: "coordination_requests";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "itinerary_operations_subgroup_id_fkey";
            columns: ["subgroup_id"];
            isOneToOne: false;
            referencedRelation: "subgroups";
            referencedColumns: ["id"];
          },
        ];
      };
      live_activity_sessions: {
        Row: {
          accent_hex: string | null;
          activity_id: string;
          current_distance_m: number;
          destination_id: string;
          device_id: string | null;
          eta_seconds: number | null;
          expires_at: string;
          group_id: string;
          id: string;
          initial_distance_m: number;
          last_progress_bucket: number;
          push_token: string | null;
          travel_mode: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          accent_hex?: string | null;
          activity_id: string;
          current_distance_m: number;
          destination_id: string;
          device_id?: string | null;
          eta_seconds?: number | null;
          expires_at?: string;
          group_id: string;
          id?: string;
          initial_distance_m: number;
          last_progress_bucket?: number;
          push_token?: string | null;
          travel_mode: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          accent_hex?: string | null;
          activity_id?: string;
          current_distance_m?: number;
          destination_id?: string;
          device_id?: string | null;
          eta_seconds?: number | null;
          expires_at?: string;
          group_id?: string;
          id?: string;
          initial_distance_m?: number;
          last_progress_bucket?: number;
          push_token?: string | null;
          travel_mode?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "live_activity_sessions_destination_id_fkey";
            columns: ["destination_id"];
            isOneToOne: false;
            referencedRelation: "itinerary_items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "live_activity_sessions_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
        ];
      };
      location_refresh_acknowledgements: {
        Row: {
          acknowledged_at: string;
          group_id: string;
          requested_at: string;
          user_id: string;
        };
        Insert: {
          acknowledged_at?: string;
          group_id: string;
          requested_at: string;
          user_id: string;
        };
        Update: {
          acknowledged_at?: string;
          group_id?: string;
          requested_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "location_refresh_acknowledgements_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
        ];
      };
      location_refresh_pending: {
        Row: {
          group_id: string;
          requested_at: string;
          requested_by: string;
          user_id: string;
        };
        Insert: {
          group_id: string;
          requested_at: string;
          requested_by: string;
          user_id: string;
        };
        Update: {
          group_id?: string;
          requested_at?: string;
          requested_by?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "location_refresh_pending_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
        ];
      };
      location_refresh_requests: {
        Row: {
          group_id: string;
          requested_at: string;
          requested_by: string;
        };
        Insert: {
          group_id: string;
          requested_at: string;
          requested_by: string;
        };
        Update: {
          group_id?: string;
          requested_at?: string;
          requested_by?: string;
        };
        Relationships: [
          {
            foreignKeyName: "location_refresh_requests_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: true;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
        ];
      };
      location_upload_events: {
        Row: {
          captured_at: string;
          course: number | null;
          group_id: string;
          horizontal_accuracy: number;
          id: string;
          ingested_at: string;
          latitude: number;
          longitude: number;
          navigation_session_id: string | null;
          sequence: number;
          source: string;
          speed: number | null;
          tracking_mode: string;
          user_id: string;
        };
        Insert: {
          captured_at: string;
          course?: number | null;
          group_id: string;
          horizontal_accuracy: number;
          id: string;
          ingested_at?: string;
          latitude: number;
          longitude: number;
          navigation_session_id?: string | null;
          sequence: number;
          source: string;
          speed?: number | null;
          tracking_mode: string;
          user_id: string;
        };
        Update: {
          captured_at?: string;
          course?: number | null;
          group_id?: string;
          horizontal_accuracy?: number;
          id?: string;
          ingested_at?: string;
          latitude?: number;
          longitude?: number;
          navigation_session_id?: string | null;
          sequence?: number;
          source?: string;
          speed?: number | null;
          tracking_mode?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "location_upload_events_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "location_upload_events_navigation_session_id_fkey";
            columns: ["navigation_session_id"];
            isOneToOne: false;
            referencedRelation: "navigation_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      member_locations: {
        Row: {
          captured_at: string | null;
          course: number | null;
          group_id: string;
          horizontal_accuracy: number | null;
          latitude: number | null;
          longitude: number | null;
          navigation_session_id: string | null;
          sequence: number | null;
          source: string | null;
          speed: number | null;
          tracking_mode: string | null;
          updated_at: string | null;
          user_id: string;
        };
        Insert: {
          captured_at?: string | null;
          course?: number | null;
          group_id: string;
          horizontal_accuracy?: number | null;
          latitude?: number | null;
          longitude?: number | null;
          navigation_session_id?: string | null;
          sequence?: number | null;
          source?: string | null;
          speed?: number | null;
          tracking_mode?: string | null;
          updated_at?: string | null;
          user_id: string;
        };
        Update: {
          captured_at?: string | null;
          course?: number | null;
          group_id?: string;
          horizontal_accuracy?: number | null;
          latitude?: number | null;
          longitude?: number | null;
          navigation_session_id?: string | null;
          sequence?: number | null;
          source?: string | null;
          speed?: number | null;
          tracking_mode?: string | null;
          updated_at?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "member_locations_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "member_locations_navigation_session_id_fkey";
            columns: ["navigation_session_id"];
            isOneToOne: false;
            referencedRelation: "navigation_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      member_privacy_settings: {
        Row: {
          local_navigation_enabled: boolean;
          sharing_enabled: boolean;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          local_navigation_enabled?: boolean;
          sharing_enabled?: boolean;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          local_navigation_enabled?: boolean;
          sharing_enabled?: boolean;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      memberships: {
        Row: {
          created_at: string;
          group_id: string;
          id: string;
          role: string;
          solo: boolean;
          status: string;
          subgroup_id: string | null;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          group_id: string;
          id?: string;
          role: string;
          solo?: boolean;
          status?: string;
          subgroup_id?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string;
          group_id?: string;
          id?: string;
          role?: string;
          solo?: boolean;
          status?: string;
          subgroup_id?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "memberships_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "memberships_subgroup_id_fkey";
            columns: ["subgroup_id"];
            isOneToOne: false;
            referencedRelation: "subgroups";
            referencedColumns: ["id"];
          },
        ];
      };
      metric_payloads: {
        Row: {
          created_at: string;
          device_id: string;
          id: string;
          kind: string;
          payload: Json;
          received_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          device_id: string;
          id: string;
          kind: string;
          payload: Json;
          received_at: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          device_id?: string;
          id?: string;
          kind?: string;
          payload?: Json;
          received_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      navigation_arrival_events: {
        Row: {
          actor_id: string;
          arrived: boolean;
          arrived_at: string | null;
          client_sequence: number | null;
          corrected_at: string | null;
          correction_note: string | null;
          destination_id: string | null;
          device_id: string | null;
          event_kind: string;
          event_sequence: number;
          group_id: string;
          id: string;
          navigation_session_id: string;
          occurred_at: string | null;
          operation_id: string;
          received_at: string;
          source: string;
          user_id: string;
        };
        Insert: {
          actor_id: string;
          arrived: boolean;
          arrived_at?: string | null;
          client_sequence?: number | null;
          corrected_at?: string | null;
          correction_note?: string | null;
          destination_id?: string | null;
          device_id?: string | null;
          event_kind: string;
          event_sequence?: number;
          group_id: string;
          id?: string;
          navigation_session_id: string;
          occurred_at?: string | null;
          operation_id: string;
          received_at?: string;
          source: string;
          user_id: string;
        };
        Update: {
          actor_id?: string;
          arrived?: boolean;
          arrived_at?: string | null;
          client_sequence?: number | null;
          corrected_at?: string | null;
          correction_note?: string | null;
          destination_id?: string | null;
          device_id?: string | null;
          event_kind?: string;
          event_sequence?: number;
          group_id?: string;
          id?: string;
          navigation_session_id?: string;
          occurred_at?: string | null;
          operation_id?: string;
          received_at?: string;
          source?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "navigation_arrival_events_destination_id_fkey";
            columns: ["destination_id"];
            isOneToOne: false;
            referencedRelation: "itinerary_items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "navigation_arrival_events_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "navigation_arrival_events_navigation_session_id_fkey";
            columns: ["navigation_session_id"];
            isOneToOne: false;
            referencedRelation: "navigation_sessions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "navigation_arrival_events_operation_id_fkey";
            columns: ["operation_id"];
            isOneToOne: true;
            referencedRelation: "core_operations";
            referencedColumns: ["operation_id"];
          },
        ];
      };
      navigation_member_states: {
        Row: {
          acknowledged_at: string | null;
          arrived_at: string | null;
          detail: Json;
          latest_accuracy_m: number | null;
          latest_distance_m: number | null;
          live_activity_id: string | null;
          local_status: string;
          navigation_session_id: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          acknowledged_at?: string | null;
          arrived_at?: string | null;
          detail?: Json;
          latest_accuracy_m?: number | null;
          latest_distance_m?: number | null;
          live_activity_id?: string | null;
          local_status?: string;
          navigation_session_id: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          acknowledged_at?: string | null;
          arrived_at?: string | null;
          detail?: Json;
          latest_accuracy_m?: number | null;
          latest_distance_m?: number | null;
          live_activity_id?: string | null;
          local_status?: string;
          navigation_session_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "navigation_member_states_navigation_session_id_fkey";
            columns: ["navigation_session_id"];
            isOneToOne: false;
            referencedRelation: "navigation_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      navigation_scope_states: {
        Row: {
          active_session_id: string | null;
          group_id: string;
          journey_state: string;
          scope_key: string;
          scope_subgroup_id: string | null;
          updated_at: string;
          version: number;
        };
        Insert: {
          active_session_id?: string | null;
          group_id: string;
          journey_state?: string;
          scope_key: string;
          scope_subgroup_id?: string | null;
          updated_at?: string;
          version?: number;
        };
        Update: {
          active_session_id?: string | null;
          group_id?: string;
          journey_state?: string;
          scope_key?: string;
          scope_subgroup_id?: string | null;
          updated_at?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "navigation_scope_states_active_session_id_fkey";
            columns: ["active_session_id"];
            isOneToOne: false;
            referencedRelation: "navigation_sessions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "navigation_scope_states_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "navigation_scope_states_scope_subgroup_id_fkey";
            columns: ["scope_subgroup_id"];
            isOneToOne: false;
            referencedRelation: "subgroups";
            referencedColumns: ["id"];
          },
        ];
      };
      navigation_session_history: {
        Row: {
          arrived: boolean;
          arrived_at: string | null;
          corrected_at: string | null;
          corrected_by: string | null;
          correction_note: string | null;
          destination_id: string | null;
          group_id: string;
          navigation_session_id: string;
          recorded_at: string;
          user_id: string;
        };
        Insert: {
          arrived?: boolean;
          arrived_at?: string | null;
          corrected_at?: string | null;
          corrected_by?: string | null;
          correction_note?: string | null;
          destination_id?: string | null;
          group_id: string;
          navigation_session_id: string;
          recorded_at?: string;
          user_id: string;
        };
        Update: {
          arrived?: boolean;
          arrived_at?: string | null;
          corrected_at?: string | null;
          corrected_by?: string | null;
          correction_note?: string | null;
          destination_id?: string | null;
          group_id?: string;
          navigation_session_id?: string;
          recorded_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "navigation_session_history_destination_id_fkey";
            columns: ["destination_id"];
            isOneToOne: false;
            referencedRelation: "itinerary_items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "navigation_session_history_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "navigation_session_history_navigation_session_id_fkey";
            columns: ["navigation_session_id"];
            isOneToOne: false;
            referencedRelation: "navigation_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      navigation_sessions: {
        Row: {
          arrival_radius_m: number;
          created_at: string;
          destination_id: string | null;
          destination_latitude: number;
          destination_longitude: number;
          destination_name: string;
          ended_at: string | null;
          expires_at: string;
          group_id: string;
          id: string;
          origin: string;
          request_id: string;
          scope_key: string;
          scope_subgroup_id: string | null;
          started_at: string;
          started_by: string;
          status: string;
          updated_at: string;
          version: number;
        };
        Insert: {
          arrival_radius_m?: number;
          created_at?: string;
          destination_id?: string | null;
          destination_latitude: number;
          destination_longitude: number;
          destination_name: string;
          ended_at?: string | null;
          expires_at?: string;
          group_id: string;
          id?: string;
          origin?: string;
          request_id: string;
          scope_key?: string;
          scope_subgroup_id?: string | null;
          started_at?: string;
          started_by: string;
          status?: string;
          updated_at?: string;
          version?: number;
        };
        Update: {
          arrival_radius_m?: number;
          created_at?: string;
          destination_id?: string | null;
          destination_latitude?: number;
          destination_longitude?: number;
          destination_name?: string;
          ended_at?: string | null;
          expires_at?: string;
          group_id?: string;
          id?: string;
          origin?: string;
          request_id?: string;
          scope_key?: string;
          scope_subgroup_id?: string | null;
          started_at?: string;
          started_by?: string;
          status?: string;
          updated_at?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "navigation_sessions_destination_id_fkey";
            columns: ["destination_id"];
            isOneToOne: false;
            referencedRelation: "itinerary_items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "navigation_sessions_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "navigation_sessions_scope_subgroup_fkey";
            columns: ["scope_subgroup_id"];
            isOneToOne: false;
            referencedRelation: "subgroups";
            referencedColumns: ["id"];
          },
        ];
      };
      notification_preferences: {
        Row: {
          add_gathering: boolean;
          arrival: boolean;
          follower_requests: boolean;
          journey: boolean;
          leader_commands: boolean;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          add_gathering?: boolean;
          arrival?: boolean;
          follower_requests?: boolean;
          journey?: boolean;
          leader_commands?: boolean;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          add_gathering?: boolean;
          arrival?: boolean;
          follower_requests?: boolean;
          journey?: boolean;
          leader_commands?: boolean;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      performance_daily_rollups: {
        Row: {
          app_version: string;
          bucket_date: string;
          build_number: string;
          cpu_percent_avg: number | null;
          cpu_time_total_ms: number | null;
          device_model: string;
          duration_p50_ms: number | null;
          duration_p95_ms: number | null;
          error_count: number;
          event_count: number;
          event_type: string;
          frame_time_p95_ms: number | null;
          js_fps_avg: number | null;
          memory_avg_mb: number | null;
          missed_frame_ratio_avg: number | null;
          operation: string;
          thermal_escalation_count: number;
          ui_fps_avg: number | null;
          updated_at: string;
        };
        Insert: {
          app_version: string;
          bucket_date: string;
          build_number: string;
          cpu_percent_avg?: number | null;
          cpu_time_total_ms?: number | null;
          device_model: string;
          duration_p50_ms?: number | null;
          duration_p95_ms?: number | null;
          error_count?: number;
          event_count: number;
          event_type: string;
          frame_time_p95_ms?: number | null;
          js_fps_avg?: number | null;
          memory_avg_mb?: number | null;
          missed_frame_ratio_avg?: number | null;
          operation: string;
          thermal_escalation_count?: number;
          ui_fps_avg?: number | null;
          updated_at?: string;
        };
        Update: {
          app_version?: string;
          bucket_date?: string;
          build_number?: string;
          cpu_percent_avg?: number | null;
          cpu_time_total_ms?: number | null;
          device_model?: string;
          duration_p50_ms?: number | null;
          duration_p95_ms?: number | null;
          error_count?: number;
          event_count?: number;
          event_type?: string;
          frame_time_p95_ms?: number | null;
          js_fps_avg?: number | null;
          memory_avg_mb?: number | null;
          missed_frame_ratio_avg?: number | null;
          operation?: string;
          thermal_escalation_count?: number;
          ui_fps_avg?: number | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      performance_events: {
        Row: {
          created_at: string;
          event_type: string;
          id: string;
          occurred_at: string;
          operation: string;
          payload: Json;
          session_id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          event_type: string;
          id: string;
          occurred_at: string;
          operation: string;
          payload?: Json;
          session_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          event_type?: string;
          id?: string;
          occurred_at?: string;
          operation?: string;
          payload?: Json;
          session_id?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      personal_premium_entitlements: {
        Row: {
          app_account_token: string | null;
          created_at: string;
          entitlement_version: number;
          environment: string | null;
          expires_at: string | null;
          external_key: string | null;
          granted_at: string;
          id: string;
          latest_transaction_id: string | null;
          original_transaction_id: string | null;
          product_id: string | null;
          source: string;
          source_signed_at: string | null;
          source_version: string | null;
          status: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          app_account_token?: string | null;
          created_at?: string;
          entitlement_version?: number;
          environment?: string | null;
          expires_at?: string | null;
          external_key?: string | null;
          granted_at?: string;
          id?: string;
          latest_transaction_id?: string | null;
          original_transaction_id?: string | null;
          product_id?: string | null;
          source?: string;
          source_signed_at?: string | null;
          source_version?: string | null;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          app_account_token?: string | null;
          created_at?: string;
          entitlement_version?: number;
          environment?: string | null;
          expires_at?: string | null;
          external_key?: string | null;
          granted_at?: string;
          id?: string;
          latest_transaction_id?: string | null;
          original_transaction_id?: string | null;
          product_id?: string | null;
          source?: string;
          source_signed_at?: string | null;
          source_version?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      premium_app_account_tokens: {
        Row: {
          app_account_token: string;
          created_at: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          app_account_token?: string;
          created_at?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          app_account_token?: string;
          created_at?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      premium_security_events: {
        Row: {
          created_at: string;
          environment: string | null;
          event_type: string;
          id: string;
          original_transaction_id: string | null;
          other_user_id: string | null;
          reason: string | null;
          user_id: string | null;
        };
        Insert: {
          created_at?: string;
          environment?: string | null;
          event_type: string;
          id?: string;
          original_transaction_id?: string | null;
          other_user_id?: string | null;
          reason?: string | null;
          user_id?: string | null;
        };
        Update: {
          created_at?: string;
          environment?: string | null;
          event_type?: string;
          id?: string;
          original_transaction_id?: string | null;
          other_user_id?: string | null;
          reason?: string | null;
          user_id?: string | null;
        };
        Relationships: [];
      };
      premium_store_notifications: {
        Row: {
          accepted: boolean;
          created_at: string;
          environment: string;
          id: string;
          notification_id: string;
          notification_type: string;
          original_transaction_id: string | null;
          product_id: string | null;
          signed_at: string;
          subtype: string | null;
          transaction_id: string | null;
        };
        Insert: {
          accepted?: boolean;
          created_at?: string;
          environment: string;
          id?: string;
          notification_id: string;
          notification_type: string;
          original_transaction_id?: string | null;
          product_id?: string | null;
          signed_at: string;
          subtype?: string | null;
          transaction_id?: string | null;
        };
        Update: {
          accepted?: boolean;
          created_at?: string;
          environment?: string;
          id?: string;
          notification_id?: string;
          notification_type?: string;
          original_transaction_id?: string | null;
          product_id?: string | null;
          signed_at?: string;
          subtype?: string | null;
          transaction_id?: string | null;
        };
        Relationships: [];
      };
      premium_store_transactions: {
        Row: {
          app_account_token: string;
          created_at: string;
          environment: string;
          expires_at: string | null;
          id: string;
          jws_sha256: string;
          original_transaction_id: string | null;
          ownership_type: string;
          product_id: string;
          purchase_date: string | null;
          revocation_date: string | null;
          signed_at: string;
          source_version: string | null;
          status: string;
          subscription_group_id: string | null;
          transaction_id: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          app_account_token: string;
          created_at?: string;
          environment: string;
          expires_at?: string | null;
          id?: string;
          jws_sha256: string;
          original_transaction_id?: string | null;
          ownership_type?: string;
          product_id: string;
          purchase_date?: string | null;
          revocation_date?: string | null;
          signed_at: string;
          source_version?: string | null;
          status: string;
          subscription_group_id?: string | null;
          transaction_id: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          app_account_token?: string;
          created_at?: string;
          environment?: string;
          expires_at?: string | null;
          id?: string;
          jws_sha256?: string;
          original_transaction_id?: string | null;
          ownership_type?: string;
          product_id?: string;
          purchase_date?: string | null;
          revocation_date?: string | null;
          signed_at?: string;
          source_version?: string | null;
          status?: string;
          subscription_group_id?: string | null;
          transaction_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      premium_team_projections: {
        Row: {
          group_id: string;
          source_version: string;
          team_premium_active: boolean;
          updated_at: string;
        };
        Insert: {
          group_id: string;
          source_version: string;
          team_premium_active?: boolean;
          updated_at?: string;
        };
        Update: {
          group_id?: string;
          source_version?: string;
          team_premium_active?: boolean;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "premium_team_projections_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: true;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
        ];
      };
      premium_transaction_bindings: {
        Row: {
          app_account_token: string | null;
          created_at: string;
          environment: string;
          original_transaction_id: string;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          app_account_token?: string | null;
          created_at?: string;
          environment: string;
          original_transaction_id: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          app_account_token?: string | null;
          created_at?: string;
          environment?: string;
          original_transaction_id?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          anonymous_expires_at: string | null;
          avatar: string | null;
          avatar_color: string | null;
          created_at: string | null;
          id: string;
          nickname: string;
          onboarding: Json | null;
          preferences: Json;
          pro: boolean;
          pro_expires_at: string | null;
          pro_plan: string | null;
          pro_purchased_at: string | null;
        };
        Insert: {
          anonymous_expires_at?: string | null;
          avatar?: string | null;
          avatar_color?: string | null;
          created_at?: string | null;
          id: string;
          nickname: string;
          onboarding?: Json | null;
          preferences?: Json;
          pro?: boolean;
          pro_expires_at?: string | null;
          pro_plan?: string | null;
          pro_purchased_at?: string | null;
        };
        Update: {
          anonymous_expires_at?: string | null;
          avatar?: string | null;
          avatar_color?: string | null;
          created_at?: string | null;
          id?: string;
          nickname?: string;
          onboarding?: Json | null;
          preferences?: Json;
          pro?: boolean;
          pro_expires_at?: string | null;
          pro_plan?: string | null;
          pro_purchased_at?: string | null;
        };
        Relationships: [];
      };
      promo_codes: {
        Row: {
          code: string;
          created_at: string | null;
          duration_days: number | null;
          expires_at: string | null;
          plan_code: string | null;
          plan_name: string;
          remaining_uses: number | null;
        };
        Insert: {
          code: string;
          created_at?: string | null;
          duration_days?: number | null;
          expires_at?: string | null;
          plan_code?: string | null;
          plan_name: string;
          remaining_uses?: number | null;
        };
        Update: {
          code?: string;
          created_at?: string | null;
          duration_days?: number | null;
          expires_at?: string | null;
          plan_code?: string | null;
          plan_name?: string;
          remaining_uses?: number | null;
        };
        Relationships: [];
      };
      promo_redemptions: {
        Row: {
          code: string;
          entitlement_id: string | null;
          group_id: string | null;
          id: string;
          redeemed_at: string;
          user_id: string;
        };
        Insert: {
          code: string;
          entitlement_id?: string | null;
          group_id?: string | null;
          id?: string;
          redeemed_at?: string;
          user_id: string;
        };
        Update: {
          code?: string;
          entitlement_id?: string | null;
          group_id?: string | null;
          id?: string;
          redeemed_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "promo_redemptions_code_fkey";
            columns: ["code"];
            isOneToOne: false;
            referencedRelation: "promo_codes";
            referencedColumns: ["code"];
          },
          {
            foreignKeyName: "promo_redemptions_entitlement_id_fkey";
            columns: ["entitlement_id"];
            isOneToOne: false;
            referencedRelation: "trip_entitlements";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "promo_redemptions_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
        ];
      };
      public_profiles: {
        Row: {
          avatar: string | null;
          avatar_color: string | null;
          id: string;
          nickname: string;
        };
        Insert: {
          avatar?: string | null;
          avatar_color?: string | null;
          id: string;
          nickname: string;
        };
        Update: {
          avatar?: string | null;
          avatar_color?: string | null;
          id?: string;
          nickname?: string;
        };
        Relationships: [
          {
            foreignKeyName: "public_profiles_id_fkey";
            columns: ["id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      push_tokens: {
        Row: {
          device_id: string | null;
          platform: string;
          token: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          device_id?: string | null;
          platform?: string;
          token: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          device_id?: string | null;
          platform?: string;
          token?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      revoked_installation_sessions: {
        Row: {
          device_id: string;
          session_id: string;
          user_id: string;
        };
        Insert: {
          device_id: string;
          session_id: string;
          user_id: string;
        };
        Update: {
          device_id?: string;
          session_id?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      reward_sessions: {
        Row: {
          ad_unit: string;
          created_at: string;
          credited_at: string | null;
          expires_at: string;
          google_transaction_id: string | null;
          id: string;
          platform: string;
          session_ref: string;
          status: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          ad_unit: string;
          created_at?: string;
          credited_at?: string | null;
          expires_at: string;
          google_transaction_id?: string | null;
          id?: string;
          platform: string;
          session_ref: string;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          ad_unit?: string;
          created_at?: string;
          credited_at?: string | null;
          expires_at?: string;
          google_transaction_id?: string | null;
          id?: string;
          platform?: string;
          session_ref?: string;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      store_product_catalog: {
        Row: {
          active: boolean;
          code: string;
          created_at: string;
          display_name: string;
          effect_json: Json;
          price_tokens: number;
          scope: string;
          sort_order: number;
          updated_at: string;
        };
        Insert: {
          active?: boolean;
          code: string;
          created_at?: string;
          display_name: string;
          effect_json?: Json;
          price_tokens: number;
          scope: string;
          sort_order?: number;
          updated_at?: string;
        };
        Update: {
          active?: boolean;
          code?: string;
          created_at?: string;
          display_name?: string;
          effect_json?: Json;
          price_tokens?: number;
          scope?: string;
          sort_order?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      subgroup_cleanup_audit: {
        Row: {
          deleted_at: string;
          deleted_by: string | null;
          group_id: string;
          id: string;
          reason: string;
          subgroup_id: string;
        };
        Insert: {
          deleted_at?: string;
          deleted_by?: string | null;
          group_id: string;
          id?: string;
          reason?: string;
          subgroup_id: string;
        };
        Update: {
          deleted_at?: string;
          deleted_by?: string | null;
          group_id?: string;
          id?: string;
          reason?: string;
          subgroup_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "subgroup_cleanup_audit_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
        ];
      };
      subgroup_invites: {
        Row: {
          created_at: string | null;
          group_id: string;
          id: string;
          invitee_id: string;
          inviter_id: string;
          status: string;
          subgroup_id: string;
        };
        Insert: {
          created_at?: string | null;
          group_id: string;
          id?: string;
          invitee_id: string;
          inviter_id: string;
          status?: string;
          subgroup_id: string;
        };
        Update: {
          created_at?: string | null;
          group_id?: string;
          id?: string;
          invitee_id?: string;
          inviter_id?: string;
          status?: string;
          subgroup_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "subgroup_invites_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "subgroup_invites_subgroup_id_fkey";
            columns: ["subgroup_id"];
            isOneToOne: false;
            referencedRelation: "subgroups";
            referencedColumns: ["id"];
          },
        ];
      };
      subgroups: {
        Row: {
          created_at: string | null;
          group_id: string;
          id: string;
          leader_id: string | null;
          mode: string;
          name: string;
          parent_subgroup_id: string | null;
        };
        Insert: {
          created_at?: string | null;
          group_id: string;
          id?: string;
          leader_id?: string | null;
          mode?: string;
          name: string;
          parent_subgroup_id?: string | null;
        };
        Update: {
          created_at?: string | null;
          group_id?: string;
          id?: string;
          leader_id?: string | null;
          mode?: string;
          name?: string;
          parent_subgroup_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "subgroups_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "subgroups_parent_subgroup_id_fkey";
            columns: ["parent_subgroup_id"];
            isOneToOne: false;
            referencedRelation: "subgroups";
            referencedColumns: ["id"];
          },
        ];
      };
      telemetry_quota_usage: {
        Row: {
          bucket_start: string;
          event_count: number;
          payload_bytes: number;
          period: string;
          user_id: string;
        };
        Insert: {
          bucket_start: string;
          event_count: number;
          payload_bytes: number;
          period: string;
          user_id: string;
        };
        Update: {
          bucket_start?: string;
          event_count?: number;
          payload_bytes?: number;
          period?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      telemetry_retained_usage: {
        Row: {
          event_count: number;
          payload_bytes: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          event_count: number;
          payload_bytes: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          event_count?: number;
          payload_bytes?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      token_ledger: {
        Row: {
          balance_after: number;
          created_at: string;
          delta: number;
          external_ref: string | null;
          group_id: string | null;
          id: string;
          metadata: Json;
          product_code: string | null;
          reason: string;
          user_id: string;
        };
        Insert: {
          balance_after: number;
          created_at?: string;
          delta: number;
          external_ref?: string | null;
          group_id?: string | null;
          id?: string;
          metadata?: Json;
          product_code?: string | null;
          reason: string;
          user_id: string;
        };
        Update: {
          balance_after?: number;
          created_at?: string;
          delta?: number;
          external_ref?: string | null;
          group_id?: string | null;
          id?: string;
          metadata?: Json;
          product_code?: string | null;
          reason?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "token_ledger_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
        ];
      };
      token_wallets: {
        Row: {
          balance: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          balance?: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          balance?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      trip_entitlements: {
        Row: {
          created_at: string;
          expires_at: string | null;
          group_id: string;
          id: string;
          owner_user_id: string;
          plan_code: string;
          promo_code: string | null;
          source: string;
          started_at: string;
          status: string;
          transaction_id: string | null;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          expires_at?: string | null;
          group_id: string;
          id?: string;
          owner_user_id: string;
          plan_code: string;
          promo_code?: string | null;
          source: string;
          started_at?: string;
          status?: string;
          transaction_id?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          expires_at?: string | null;
          group_id?: string;
          id?: string;
          owner_user_id?: string;
          plan_code?: string;
          promo_code?: string | null;
          source?: string;
          started_at?: string;
          status?: string;
          transaction_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "trip_entitlements_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
        ];
      };
      trip_extra_point_credits: {
        Row: {
          balance: number;
          group_id: string;
          updated_at: string;
        };
        Insert: {
          balance?: number;
          group_id: string;
          updated_at?: string;
        };
        Update: {
          balance?: number;
          group_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "trip_extra_point_credits_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: true;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
        ];
      };
      user_entitlements: {
        Row: {
          created_at: string;
          entitlement_code: string;
          granted_at: string;
          id: string;
          source: string;
          status: string;
          transaction_ref: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          entitlement_code: string;
          granted_at?: string;
          id?: string;
          source: string;
          status?: string;
          transaction_ref?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          entitlement_code?: string;
          granted_at?: string;
          id?: string;
          source?: string;
          status?: string;
          transaction_ref?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      visited_waypoints: {
        Row: {
          arrival_id: string | null;
          arrived_at: string | null;
          destination_id: string | null;
          group_id: string | null;
          id: string;
          latitude: number;
          longitude: number;
          name: string;
          navigation_session_id: string | null;
          user_id: string;
        };
        Insert: {
          arrival_id?: string | null;
          arrived_at?: string | null;
          destination_id?: string | null;
          group_id?: string | null;
          id?: string;
          latitude: number;
          longitude: number;
          name: string;
          navigation_session_id?: string | null;
          user_id: string;
        };
        Update: {
          arrival_id?: string | null;
          arrived_at?: string | null;
          destination_id?: string | null;
          group_id?: string | null;
          id?: string;
          latitude?: number;
          longitude?: number;
          name?: string;
          navigation_session_id?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "visited_waypoints_arrival_id_fkey";
            columns: ["arrival_id"];
            isOneToOne: true;
            referencedRelation: "destination_arrivals";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "visited_waypoints_destination_id_fkey";
            columns: ["destination_id"];
            isOneToOne: false;
            referencedRelation: "itinerary_items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "visited_waypoints_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "visited_waypoints_navigation_session_id_fkey";
            columns: ["navigation_session_id"];
            isOneToOne: false;
            referencedRelation: "navigation_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      accept_storekit_notification: { Args: { p_notification_id: string | null; p_transaction_id: string | null; p_original_transaction_id: string | null; p_product_id: string | null; p_signed_at: string | null }; Returns: Json };
      accept_subgroup_invite: { Args: { p_invite: string | null }; Returns: undefined };
      ack_my_location_refresh: { Args: { p_group_id: string | null; p_requested_at: string | null }; Returns: boolean };
      ack_navigation_session: { Args: { p_session_id: string | null; p_status: string | null; p_detail?: Json | null }; Returns: Database['public']['Tables']["navigation_member_states"]['Row'] };
      add_itinerary_item: { Args: { p_group_id: string | null; p_subgroup_id: string | null; p_title: string | null; p_address: string | null; p_latitude: number | null; p_longitude: number | null; p_day?: number | null; p_kind?: string | null; p_stay_anchor?: boolean | null }; Returns: string };
      allow_anonymous_expiry_write: { Args: Record<PropertyKey, never>; Returns: undefined };
      allow_entitlement_profile_write: { Args: Record<PropertyKey, never>; Returns: undefined };
      anonymous_access_is_active: { Args: { p_uid: string | null }; Returns: boolean };
      apply_core_operation: { Args: { p_operation_id: string | null; p_group_id: string | null; p_entity_type: string | null; p_entity_id: string | null; p_entity_version: number | null; p_operation_type: string | null; p_payload: Json | null; p_created_at?: string | null }; Returns: Json };
      apply_core_operation_v2: { Args: { p_operation_id: string | null; p_group_id: string | null; p_actor_id: string | null; p_entity_type: string | null; p_entity_id: string | null; p_entity_version: number | null; p_operation_type: string | null; p_payload: Json | null; p_sequence: number | null; p_dependency_ids?: string[] | null; p_created_at?: string | null }; Returns: Json };
      apply_core_operation_v3: { Args: { p_operation_id: string | null; p_group_id: string | null; p_actor_id: string | null; p_entity_type: string | null; p_entity_id: string | null; p_entity_version: number | null; p_operation_type: string | null; p_payload: Json | null; p_sequence: number | null; p_dependency_ids?: string[] | null; p_created_at?: string | null }; Returns: Json };
      apply_leader_gathering_switch: { Args: { p_operation_id: string | null; p_group_id: string | null; p_entity_id: string | null; p_entity_version: number | null; p_destination_id: string | null; p_created_at?: string | null }; Returns: Json };
      apply_personal_premium_projection: { Args: { p_user_id: string | null; p_status: string | null; p_product_id?: string | null; p_expires_at?: string | null; p_source?: string | null; p_source_version?: string | null; p_external_key?: string | null; p_app_account_token?: string | null; p_source_signed_at?: string | null }; Returns: Json };
      apply_storekit_transaction: { Args: { p_user_id: string | null; p_transaction_id: string | null; p_original_transaction_id: string | null; p_product_id: string | null; p_subscription_group_id: string | null; p_environment: string | null; p_ownership_type: string | null; p_app_account_token: string | null; p_status: string | null; p_purchase_date: string | null; p_expires_at: string | null; p_revocation_date: string | null; p_signed_at: string | null; p_jws_sha256: string | null; p_source_version?: string | null }; Returns: Json };
      apply_trip_storekit_notification: { Args: { p_notification_id: string | null; p_user_id: string | null; p_transaction_id: string | null; p_original_transaction_id: string | null; p_product_id: string | null; p_app_account_token: string | null; p_signed_at: string | null }; Returns: Json };
      apply_verified_purchase: { Args: { p_group_id: string | null; p_transaction_id: string | null; p_product_id?: string | null }; Returns: Json };
      apply_verified_trip_storekit_purchase: { Args: { p_user_id: string | null; p_group_id: string | null; p_transaction_id: string | null; p_original_transaction_id: string | null; p_product_id: string | null; p_environment: string | null; p_ownership_type: string | null; p_app_account_token: string | null; p_purchase_date: string | null; p_signed_at: string | null; p_jws_sha256: string | null }; Returns: Json };
      background_beat: { Args: { p_group_id: string | null; p_actor_id: string | null; p_core_operations?: Json | null; p_location_events?: Json | null; p_refresh?: Json | null; p_live_activity?: Json | null; p_control?: Json | null }; Returns: Json };
      can_manage_itinerary_scope: { Args: { p_group_id: string | null; p_subgroup_id: string | null; p_user_id?: string | null }; Returns: boolean };
      cancel_coordination_request: { Args: { p_request_id: string | null }; Returns: Database['public']['Tables']["coordination_requests"]['Row'] };
      cancel_navigation_session: { Args: { p_session_id: string | null; p_expected_version: number | null }; Returns: Database['public']['Tables']["navigation_sessions"]['Row'] };
      cleanup_expired_anonymous_accounts: { Args: Record<PropertyKey, never>; Returns: number };
      clear_anonymous_expiry_if_registered: { Args: { p_uid: string | null }; Returns: undefined };
      clear_daily_accommodation_with_downgrade: { Args: { p_group_id: string | null; p_stay_date: string | null; p_day?: number | null }; Returns: undefined };
      complete_gathering_stop: { Args: { p_group_id: string | null; p_destination_id: string | null }; Returns: undefined };
      complete_navigation_session: { Args: { p_session_id: string | null; p_expected_version: number | null }; Returns: Database['public']['Tables']["navigation_sessions"]['Row'] };
      consume_google_maps_quota: { Args: { p_action: string | null; p_limit: number | null; p_user_id?: string | null }; Returns: boolean };
      consume_telemetry_quota: { Args: { p_user_id: string | null; p_payload_bytes: number | null }; Returns: undefined };
      coordination_apply_outcome: { Args: { p_request: Database['public']['Tables']["coordination_requests"]['Row'] | null; p_option_id: string | null; p_actor: string | null }; Returns: string };
      coordination_close_request: { Args: { p_request_id: string | null; p_option_id: string | null; p_source: string | null; p_actor: string | null; p_status?: string | null }; Returns: Database['public']['Tables']["coordination_requests"]['Row'] };
      coordination_compute_outcome: { Args: { p_policy: string | null; p_default_outcome: string | null; p_eligible_user_ids: string[] | null; p_response_user_ids: string[] | null; p_response_option_ids: string[] | null }; Returns: Json };
      coordination_option_ids: { Args: { p_options: Json | null }; Returns: string[] };
      coordination_user_eligible: { Args: { p_group_id: string | null; p_subgroup_id: string | null; p_user_id: string | null }; Returns: boolean };
      coordination_validate_options: { Args: { p_options: Json | null; p_default_outcome: string | null }; Returns: undefined };
      core_itinerary_state: { Args: { p_group_id: string | null }; Returns: Json };
      core_record_conflict_v2: { Args: { p_operation_id: string | null; p_group_id: string | null; p_actor_id: string | null; p_entity_type: string | null; p_entity_id: string | null; p_entity_version: number | null; p_operation_type: string | null; p_payload: Json | null; p_sequence: number | null; p_dependency_ids: string[] | null; p_created_at: string | null; p_code: string | null; p_message: string | null; p_server_version?: number | null; p_server_state?: Json | null }; Returns: Json };
      core_v3_conflict: { Args: { p_operation_id: string | null; p_group_id: string | null; p_actor_id: string | null; p_entity_type: string | null; p_entity_id: string | null; p_entity_version: number | null; p_operation_type: string | null; p_payload: Json | null; p_sequence: number | null; p_dependency_ids: string[] | null; p_created_at: string | null; p_code: string | null; p_message: string | null; p_server_version?: number | null; p_server_state?: Json | null; p_device_id?: string | null; p_scope_key?: string | null; p_session_id?: string | null; p_occurred_at?: string | null }; Returns: Json };
      core_v3_enqueue_notification: { Args: { p_operation_id: string | null; p_group_id: string | null; p_sender_id: string | null; p_scope_subgroup_id: string | null; p_payload: Json | null; p_received_at: string | null }; Returns: Json };
      core_v3_operation_resource_key: { Args: { p_operation_type: string | null; p_entity_type: string | null; p_entity_id: string | null; p_payload: Json | null; p_session_id: string | null; p_scope_key: string | null; p_operation_id?: string | null }; Returns: string };
      create_coordination_request: { Args: { p_group_id: string | null; p_subgroup_id: string | null; p_subject: string | null; p_subject_kind: string | null; p_options: Json | null; p_deadline: string | null; p_policy: string | null; p_default_outcome: string | null }; Returns: Database['public']['Tables']["coordination_requests"]['Row'] };
      create_group: { Args: { p_name: string | null }; Returns: Database['public']['Tables']["groups"]['Row'] };
      create_reward_session: { Args: { p_platform: string | null; p_ad_unit?: string | null }; Returns: Json };
      credit_rewarded_ad_transaction: { Args: { p_session_ref: string | null; p_google_transaction_id: string | null; p_ad_unit: string | null; p_reward_amount: string | null; p_reward_item: string | null; p_platform_hint?: string | null }; Returns: Json };
      current_push_member_ids: { Args: { p_group_id: string | null; p_user_ids: string[] | null }; Returns: { user_id: string }[] };
      decline_subgroup_invite: { Args: { p_invite: string | null }; Returns: undefined };
      delete_anonymous_account: { Args: Record<PropertyKey, never>; Returns: undefined };
      delete_destination: { Args: { p_group_id: string | null; p_destination_id: string | null }; Returns: undefined };
      delete_orphan_group: { Args: { p_group_id: string | null }; Returns: undefined };
      effective_live_activity_entitlement: { Args: { p_user_id: string | null; p_group_id?: string | null }; Returns: boolean };
      ensure_anonymous_expiry: { Args: { p_uid: string | null }; Returns: string };
      ensure_token_wallet: { Args: { p_user_id: string | null }; Returns: Database['public']['Tables']["token_wallets"]['Row'] };
      expire_stale_entitlements: { Args: { p_group_id?: string | null }; Returns: undefined };
      expire_stale_reward_sessions: { Args: { p_user_id?: string | null }; Returns: undefined };
      generate_group_invite_code: { Args: Record<PropertyKey, never>; Returns: string };
      get_group_location_refresh_acknowledgements: { Args: { p_group_id: string | null; p_requested_at: string | null }; Returns: Json };
      get_group_public_recovery_snapshot: { Args: { p_group_id: string | null }; Returns: Json };
      get_group_recovery_snapshot: { Args: { p_group_id: string | null }; Returns: Json };
      get_kml_import_quota: { Args: Record<PropertyKey, never>; Returns: number };
      get_or_create_premium_app_account_token: { Args: Record<PropertyKey, never>; Returns: string };
      get_premium_projection: { Args: { p_group_id?: string | null }; Returns: Json };
      get_store_snapshot: { Args: { p_group_id?: string | null }; Returns: Json };
      get_trip_entitlement: { Args: { p_group_id: string | null }; Returns: Json };
      group_has_active_premium: { Args: { p_group_id: string | null }; Returns: boolean };
      group_has_active_subscription_premium: { Args: { p_group_id: string | null }; Returns: boolean };
      group_member_count: { Args: { p_group_id: string | null }; Returns: number };
      import_itinerary_batch: { Args: { p_group_id: string | null; p_subgroup_id: string | null; p_day: number | null; p_items: Json | null }; Returns: number };
      ingest_diagnostic_batch: { Args: { p_events: Json | null }; Returns: Json };
      ingest_location_batch: { Args: { p_events: Json | null }; Returns: Json };
      ingest_metric_payload: { Args: { p_id: string | null; p_device_id: string | null; p_kind: string | null; p_payload: Json | null; p_received_at: string | null }; Returns: boolean };
      ingest_performance_batch: { Args: { p_events: Json | null }; Returns: Json };
      invite_to_subgroup: { Args: { p_subgroup: string | null; p_invitee: string | null }; Returns: Database['public']['Tables']["subgroup_invites"]['Row'] };
      is_allowed_rewarded_ad_unit: { Args: { p_ad_unit: string | null }; Returns: boolean };
      is_auth_user_anonymous: { Args: { p_uid: string | null }; Returns: boolean };
      join_group: { Args: { p_code: string | null }; Returns: Database['public']['Tables']["groups"]['Row'] };
      kick_group_member: { Args: { p_group_id: string | null; p_user_id: string | null }; Returns: string };
      list_my_pending_location_refreshes: { Args: Record<PropertyKey, never>; Returns: { group_id: string; requested_by: string; requested_at: string }[] };
      lock_trip_storekit_transaction: { Args: { p_original_transaction_id: string | null }; Returns: undefined };
      override_coordination_request: { Args: { p_request_id: string | null; p_option_id: string | null }; Returns: Database['public']['Tables']["coordination_requests"]['Row'] };
      performance_number: { Args: { p_payload: Json | null; p_key: string | null }; Returns: number };
      personal_premium_is_live: { Args: { p_status: string | null; p_expires_at: string | null }; Returns: boolean };
      process_due_coordination_requests: { Args: Record<PropertyKey, never>; Returns: Json };
      process_meet_time_pushes: { Args: Record<PropertyKey, never>; Returns: number };
      profile_has_lifetime_premium: { Args: { p_user_id: string | null }; Returns: boolean };
      promote_itinerary_first_stop: { Args: { p_destination_id: string | null }; Returns: undefined };
      purge_expired_telemetry: { Args: Record<PropertyKey, never>; Returns: number };
      quick_add_itinerary_item: { Args: { p_group_id: string | null; p_subgroup_id: string | null; p_title: string | null; p_address: string | null; p_latitude: number | null; p_longitude: number | null; p_day: number | null; p_kind?: string | null; p_stay_anchor?: boolean | null }; Returns: string };
      recompute_team_premium_projection: { Args: { p_group_id: string | null }; Returns: Database['public']['Tables']["premium_team_projections"]['Row'] };
      record_destination_arrival: { Args: { p_group_id: string | null; p_destination_id: string | null; p_user_id: string | null; p_source: string | null; p_marked_by: string | null }; Returns: string };
      record_premium_security_event: { Args: { p_event_type: string | null; p_user_id: string | null; p_other_user_id: string | null; p_original_transaction_id: string | null; p_environment: string | null; p_reason: string | null }; Returns: undefined };
      record_storekit_notification: { Args: { p_notification_id: string | null; p_notification_type: string | null; p_subtype: string | null; p_environment: string | null; p_transaction_id: string | null; p_original_transaction_id: string | null; p_product_id: string | null; p_signed_at: string | null }; Returns: Json };
      redeem_promo_code: { Args: { p_code: string | null }; Returns: Json } | { Args: { p_code: string | null; p_group_id?: string | null }; Returns: Json };
      redeem_store_product: { Args: { p_product_code: string | null; p_group_id?: string | null; p_client_request_key?: string | null }; Returns: Json };
      reorder_itinerary_items: { Args: { p_group_id: string | null; p_updates: Json | null }; Returns: number };
      report_straggler: { Args: { p_group_id: string | null; p_member_id: string | null; p_distance_m?: number | null }; Returns: undefined };
      request_group_location_refresh: { Args: { p_group_id: string | null }; Returns: Json };
      resolve_coordination_request_deadline: { Args: { p_request_id: string | null }; Returns: Database['public']['Tables']["coordination_requests"]['Row'] };
      resolve_due_coordination_requests: { Args: { p_group_id: string | null }; Returns: Database['public']['Tables']["coordination_requests"]['Row'][] };
      resolve_gather_point_request: { Args: { p_request_id: string | null; p_approve: boolean | null }; Returns: Json };
      resolve_gathering_start: { Args: { p_request_id: string | null; p_approve: boolean | null }; Returns: undefined };
      respond_to_coordination_request: { Args: { p_request_id: string | null; p_option_id: string | null }; Returns: Database['public']['Tables']["coordination_responses"]['Row'] };
      restore_entitlements: { Args: { p_group_id?: string | null }; Returns: Json };
      revoke_installation_capabilities: { Args: { p_device_id: string | null; p_push_token?: string | null; p_activity_ids?: string[] | null }; Returns: undefined };
      revoke_trip_entitlement: { Args: { p_entitlement_id: string | null; p_reason?: string | null }; Returns: Json };
      rewarded_ad_unit_for_platform: { Args: { p_platform: string | null }; Returns: string };
      rollup_performance_day: { Args: { p_day: string | null }; Returns: undefined };
      self_merge: { Args: { p_group: string | null }; Returns: undefined };
      self_split: { Args: { p_group: string | null; p_name: string | null }; Returns: Database['public']['Tables']["subgroups"]['Row'] };
      set_accommodation_auto_add: { Args: { p_group_id: string | null; p_enabled: boolean | null }; Returns: undefined };
      set_daily_accommodation_with_auto_add: { Args: { p_group_id: string | null; p_stay_date: string | null; p_title: string | null; p_address: string | null; p_latitude: number | null; p_longitude: number | null; p_source_destination_id?: string | null; p_day?: number | null }; Returns: Json };
      set_destination_arrival: { Args: { p_destination_id: string | null; p_target_user_id: string | null; p_arrived: boolean | null }; Returns: undefined };
      set_destination_arrival_at: { Args: { p_destination_id: string | null; p_target_user_id: string | null; p_arrived: boolean | null; p_arrived_at?: string | null }; Returns: undefined };
      set_journey_target: { Args: { p_group_id: string | null; p_destination_id?: string | null }; Returns: undefined };
      set_manual_completion: { Args: { p_group_id: string | null; p_enabled: boolean | null }; Returns: undefined };
      set_solo: { Args: { p_group: string | null; p_solo: boolean | null }; Returns: undefined };
      start_navigation_session: { Args: { p_group_id: string | null; p_destination_id: string | null; p_request_id: string | null }; Returns: Database['public']['Tables']["navigation_sessions"]['Row'] };
      start_navigation_session_switch: { Args: { p_group_id: string | null; p_destination_id: string | null; p_request_id: string | null }; Returns: Database['public']['Tables']["navigation_sessions"]['Row'] };
      submit_feedback: { Args: { p_context_tag: string | null; p_description: string | null }; Returns: string };
      submit_gather_point_request: { Args: { p_group_id: string | null; p_subgroup_id: string | null; p_items: Json | null }; Returns: string };
      sync_group: { Args: { p_group_id: string | null; p_actor_id: string | null; p_core_operations?: Json | null; p_location_events?: Json | null; p_refresh?: Json | null }; Returns: Json };
      trip_store_revocation_status: { Args: { p_transaction_id: string | null }; Returns: string };
      update_reward_session_status: { Args: { p_session_ref: string | null; p_status: string | null }; Returns: Json };
      user_has_live_activity_lifetime: { Args: { p_user_id: string | null }; Returns: boolean };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;
type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] & DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema['Tables']
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema['Tables']
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema['Enums']
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never;
