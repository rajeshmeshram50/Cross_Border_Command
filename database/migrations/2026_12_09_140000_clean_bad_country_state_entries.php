<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Masters cleanup — wrong entries found on dev (found by what they are, never by id,
 * because ids differ per database; on a database without them this does nothing):
 *  1. country "New" (ISO "N") — a test row, not a country;
 *  2. state "Maharashtra" under a country other than India (was under Zimbabwe);
 *  3. a GST state code on a non-India state when an India state already has that code
 *     (code 03 on Punjab, Pakistan — 03 belongs to Punjab, India);
 *  4. state codes whose state no longer exists.
 *
 * A country / state still used by an employee, vendor address, warehouse or port is
 * set Inactive instead of deleted, so no record loses its link. State codes are not
 * referenced by id anywhere (GST looks them up through the state), so they are deleted.
 */
return new class extends Migration
{
    private const COUNTRY_REFS = [
        ['master_states', 'country_id'], ['employees', 'country_id'], ['vendor_addresses', 'country_id'],
        ['inventory_warehouses', 'country_id'], ['master_warehouse_master', 'country_id'], ['master_port_of_discharge', 'country_id'],
    ];
    private const STATE_REFS = [
        ['employees', 'state_id'], ['vendor_addresses', 'state_id'], ['inventory_warehouses', 'state_id'],
        ['master_warehouse_master', 'state_id'], ['master_state_codes', 'state_id'],
    ];

    public function up(): void
    {
        DB::transaction(function () {
            $india = DB::table('master_countries')->whereRaw('LOWER(TRIM(name)) = ?', ['india'])->value('id');

            // 1. Test country "New".
            foreach (DB::table('master_countries')->whereRaw('LOWER(TRIM(name)) = ?', ['new'])->whereRaw("UPPER(TRIM(COALESCE(iso_code, ''))) IN ('N', '')")->pluck('id') as $id) {
                $this->removeOrDeactivate('master_countries', $id, self::COUNTRY_REFS);
            }

            // 2. "Maharashtra" under any country but India.
            if ($india) {
                foreach (DB::table('master_states')->whereRaw('LOWER(TRIM(name)) = ?', ['maharashtra'])->where('country_id', '!=', (string) $india)->pluck('id') as $id) {
                    DB::table('master_state_codes')->where('state_id', (string) $id)->delete();
                    $this->removeOrDeactivate('master_states', $id, self::STATE_REFS);
                }
            }

            // 3. GST code on a non-India state that an India state already uses.
            if ($india) {
                $indiaStateIds = DB::table('master_states')->where('country_id', (string) $india)->pluck('id')->map(fn ($i) => (string) $i)->all();
                $indiaCodes = DB::table('master_state_codes')->whereIn('state_id', $indiaStateIds)->pluck('state_code')->map(fn ($c) => trim((string) $c))->all();
                $bad = DB::table('master_state_codes as k')
                    ->join('master_states as s', DB::raw('s.id::text'), '=', DB::raw('k.state_id::text'))
                    ->where('s.country_id', '!=', (string) $india)
                    ->whereIn(DB::raw('TRIM(k.state_code)'), $indiaCodes ?: ['__none__'])
                    ->pluck('k.id');
                if ($bad->isNotEmpty()) {
                    DB::table('master_state_codes')->whereIn('id', $bad)->delete();
                    Log::info('Masters cleanup: removed non-India state codes ' . $bad->implode(','));
                }
            }

            // 4. State codes pointing at a state that no longer exists.
            $orphans = DB::table('master_state_codes as k')
                ->whereNotExists(fn ($q) => $q->select(DB::raw(1))->from('master_states as s')->whereRaw('s.id::text = k.state_id::text'))
                ->pluck('k.id');
            if ($orphans->isNotEmpty()) {
                DB::table('master_state_codes')->whereIn('id', $orphans)->delete();
                Log::info('Masters cleanup: removed orphan state codes ' . $orphans->implode(','));
            }
        });
    }

    private function removeOrDeactivate(string $table, $id, array $refs): void
    {
        foreach ($refs as [$t, $c]) {
            if (DB::table($t)->where($c, (string) $id)->exists()) {
                DB::table($table)->where('id', $id)->update(['status' => 'Inactive', 'updated_at' => now()]);
                Log::info("Masters cleanup: {$table} #{$id} still used by {$t}.{$c} — set Inactive");
                return;
            }
        }
        DB::table($table)->where('id', $id)->delete();
        Log::info("Masters cleanup: deleted {$table} #{$id}");
    }

    /** Data cleanup only; the removed rows were wrong, so nothing is put back. */
    public function down(): void
    {
    }
};
