<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Stored supplier compliance (App\Support\SupplierCompliance::cachedStatuses).
 *
 * The supplier list and its filter drawer need the compliance status of every supplier in
 * scope; computing it live costs ~450 ms at 20,000 suppliers on every request. The result is
 * kept here per (client, supplier) - per client because the rules, segments and agreements it
 * is computed from belong to the viewing user's client.
 *
 * A row is dropped by database triggers whenever anything it was computed from changes
 * (supplier segments / main country / uploads / signed agreements / purchase orders, and the
 * client's segment rules, segments and agreement library), so it is never served stale, even
 * for writes that bypass Eloquent. valid_until is the earliest upload / agreement expiry that
 * had not passed yet: once today is later, the status may have flipped and it is recomputed.
 *
 * The triggers run at commit (deferred) and take the same advisory lock as the code that
 * computes and stores rows, so a change committed while a computation runs always removes
 * that computation's rows afterwards.
 */
return new class extends Migration
{
    private const LOCK = 7310425561;

    /** table => [function, trigger events, column] */
    private function triggers(): array
    {
        return [
            'vendors'                => ['vc_forget_vendor', 'INSERT OR DELETE OR UPDATE OF segment_id, client_id, deleted_at', 'id'],
            'vendor_segments'        => ['vc_forget_vendor', 'INSERT OR DELETE OR UPDATE', 'vendor_id'],
            'vendor_addresses'       => ['vc_forget_vendor', 'INSERT OR DELETE OR UPDATE OF vendor_id, country_id, is_primary', 'vendor_id'],
            'segment_doc_uploads'    => ['vc_forget_vendor', 'INSERT OR DELETE OR UPDATE', 'uploadable_id'],
            'clm_signature_requests' => ['vc_forget_vendor', 'INSERT OR DELETE OR UPDATE', 'party_id'],
            'p2p_purchase_orders'    => ['vc_forget_vendor', 'INSERT OR DELETE OR UPDATE OF vendor_id, client_id, deleted_at', 'vendor_id'],
            'clm_segment_rules'      => ['vc_forget_client', 'INSERT OR DELETE OR UPDATE', 'client_id'],
            'clm_segments'           => ['vc_forget_client', 'INSERT OR DELETE OR UPDATE', 'client_id'],
            'clm_agreement_library'  => ['vc_forget_client', 'INSERT OR DELETE OR UPDATE', 'client_id'],
            'master_countries'       => ['vc_forget_all',    'DELETE OR UPDATE OF name', 'id'],
        ];
    }

    public function up(): void
    {
        Schema::create('vendor_compliance', function (Blueprint $t) {
            $t->unsignedBigInteger('client_id');
            $t->unsignedBigInteger('vendor_id');
            $t->string('status', 20);
            $t->date('valid_until')->nullable();
            $t->timestamp('computed_at')->useCurrent();
            $t->primary(['client_id', 'vendor_id']);
            $t->index('vendor_id');
        });

        $lock = self::LOCK;
        // Any supplier the old or new row points at (a row of another uploadable / party type
        // only drops a row that is then recomputed - never a wrong status).
        DB::unprepared(<<<SQL
            create or replace function vc_forget_vendor() returns trigger language plpgsql as \$\$
            declare c text := TG_ARGV[0];
            begin
                perform pg_advisory_xact_lock($lock);
                if TG_OP <> 'INSERT' then
                    delete from vendor_compliance where vendor_id = (to_jsonb(OLD) ->> c)::bigint;
                end if;
                if TG_OP <> 'DELETE' then
                    delete from vendor_compliance where vendor_id = (to_jsonb(NEW) ->> c)::bigint;
                end if;
                return null;
            end \$\$;

            create or replace function vc_forget_client() returns trigger language plpgsql as \$\$
            declare o text; n text;
            begin
                perform pg_advisory_xact_lock($lock);
                if TG_OP <> 'INSERT' then o := to_jsonb(OLD) ->> 'client_id'; end if;
                if TG_OP <> 'DELETE' then n := to_jsonb(NEW) ->> 'client_id'; end if;
                -- A row of no client (shared) can count for every client.
                if (TG_OP <> 'INSERT' and o is null) or (TG_OP <> 'DELETE' and n is null) then
                    delete from vendor_compliance;
                else
                    delete from vendor_compliance where client_id in (o::bigint, n::bigint);
                end if;
                return null;
            end \$\$;

            create or replace function vc_forget_all() returns trigger language plpgsql as \$\$
            begin
                perform pg_advisory_xact_lock($lock);
                delete from vendor_compliance;
                return null;
            end \$\$;
        SQL);

        foreach ($this->triggers() as $table => [$fn, $events, $col]) {
            if (!Schema::hasTable($table)) continue;
            DB::unprepared("create constraint trigger vc_{$table} after {$events} on \"{$table}\""
                . " deferrable initially deferred for each row execute function {$fn}('{$col}')");
        }
    }

    public function down(): void
    {
        foreach (array_keys($this->triggers()) as $table) {
            if (Schema::hasTable($table)) DB::unprepared("drop trigger if exists vc_{$table} on \"{$table}\"");
        }
        DB::unprepared('drop function if exists vc_forget_vendor(); drop function if exists vc_forget_client(); drop function if exists vc_forget_all();');
        Schema::dropIfExists('vendor_compliance');
    }
};
