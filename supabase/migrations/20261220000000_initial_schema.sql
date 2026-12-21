


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE EXTENSION IF NOT EXISTS "pg_graphql" WITH SCHEMA "graphql";






CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";






CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";






CREATE OR REPLACE FUNCTION "public"."get_user_salts"("user_email" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" STRICT SECURITY DEFINER
    SET "search_path" TO 'public', 'extensions', 'pg_temp'
    AS $$
DECLARE
  result JSONB;
  dummy_auth_salt TEXT;
  dummy_kek_salt TEXT;
  normalized_email TEXT;
BEGIN
  normalized_email := lower(user_email);

  SELECT jsonb_build_object('auth_salt', au.auth_salt, 'kek_salt', au.kek_salt)
  INTO result
  FROM public.authorized_users au
  JOIN auth.users u ON au.id = u.id 
  WHERE u.email = normalized_email;
  
  IF result IS NULL THEN
    dummy_auth_salt := encode(digest(normalized_email || 'dummy_auth_pepper_v1', 'sha256'), 'hex');
    dummy_kek_salt := encode(digest(normalized_email || 'dummy_kek_pepper_v1', 'sha256'), 'hex');
    
    result := jsonb_build_object('auth_salt', dummy_auth_salt, 'kek_salt', dummy_kek_salt);
  END IF;

  RETURN result;
END;
$$;


ALTER FUNCTION "public"."get_user_salts"("user_email" "text") OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."authorized_users" (
    "id" "uuid" NOT NULL,
    "auth_salt" "text" NOT NULL,
    "kek_salt" "text" NOT NULL,
    "encrypted_dek" "text" NOT NULL,
    "dek_iv" "text" NOT NULL,
    "setup_complete" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."authorized_users" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_documents" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" DEFAULT "auth"."uid"() NOT NULL,
    "doc_type" "text" NOT NULL,
    "encrypted_blob" "text" NOT NULL,
    "iv" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."user_documents" OWNER TO "postgres";


ALTER TABLE ONLY "public"."authorized_users"
    ADD CONSTRAINT "authorized_users_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_documents"
    ADD CONSTRAINT "user_documents_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."authorized_users"
    ADD CONSTRAINT "authorized_users_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON UPDATE CASCADE ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_documents"
    ADD CONSTRAINT "user_documents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON UPDATE CASCADE ON DELETE CASCADE;



CREATE POLICY "Individuals can alter their own documents" ON "public"."user_documents" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id"));



CREATE POLICY "Individuals can view their own data" ON "public"."authorized_users" FOR SELECT USING ((( SELECT "auth"."uid"() AS "uid") = "id"));



CREATE POLICY "Users can insert their own metadata" ON "public"."authorized_users" FOR INSERT WITH CHECK (("auth"."uid"() = "id"));



ALTER TABLE "public"."authorized_users" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_documents" ENABLE ROW LEVEL SECURITY;




ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";


GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";

























































































































































REVOKE ALL ON FUNCTION "public"."get_user_salts"("user_email" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_user_salts"("user_email" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."get_user_salts"("user_email" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_user_salts"("user_email" "text") TO "service_role";


















GRANT ALL ON TABLE "public"."authorized_users" TO "anon";
GRANT ALL ON TABLE "public"."authorized_users" TO "authenticated";
GRANT ALL ON TABLE "public"."authorized_users" TO "service_role";



GRANT ALL ON TABLE "public"."user_documents" TO "anon";
GRANT ALL ON TABLE "public"."user_documents" TO "authenticated";
GRANT ALL ON TABLE "public"."user_documents" TO "service_role";









ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";































