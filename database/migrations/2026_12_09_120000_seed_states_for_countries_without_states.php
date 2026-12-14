<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Masters › States: 163 of the 249 countries had no states, so an address in those
 * countries could not be saved (State is required and must belong to the Country).
 *
 * Adds the ISO 3166-2 first-level subdivisions from database/data/world_states.json
 * (142 countries, 1,963 states). The 21 territories that have no subdivisions
 * (Gibraltar, Vatican City, Macau…) get one state with the country's own name.
 *
 * Safe on every database:
 *  - countries are matched by ISO code (global rows only), never by id — ids differ
 *    between databases and existing ids are never changed;
 *  - a state that already exists for that country (same name, any case) is skipped,
 *    so it can run again and nothing is duplicated;
 *  - nothing existing is updated or deleted.
 */
return new class extends Migration
{
    public function up(): void
    {
        $file = database_path('data/world_states.json');
        if (!is_file($file)) return;
        $data = json_decode(file_get_contents($file), true);

        $countries = DB::table('master_countries')
            ->whereNull('client_id')->whereNull('branch_id')
            ->get(['id', 'name', 'iso_code'])
            ->keyBy(fn ($c) => strtoupper(trim((string) $c->iso_code)));

        $existing = [];
        foreach (DB::table('master_states')->get(['country_id', 'name']) as $s) {
            $existing[(string) $s->country_id][mb_strtolower(trim((string) $s->name))] = true;
        }

        $createdBy = DB::table('users')->where('user_type', 'super_admin')->orderBy('id')->value('id');
        $now = now();
        $rows = [];
        $add = function ($country, string $name) use (&$rows, &$existing, $createdBy, $now) {
            $cid = (string) $country->id;
            $key = mb_strtolower(trim($name));
            if ($key === '' || isset($existing[$cid][$key])) return;
            $existing[$cid][$key] = true;
            $rows[] = [
                'client_id' => null, 'branch_id' => null, 'country_id' => $cid, 'name' => $name,
                'status' => 'Active', 'created_by' => $createdBy, 'created_at' => $now, 'updated_at' => $now,
            ];
        };

        foreach ($data['states'] ?? [] as $iso => $names) {
            if (!$country = $countries->get(strtoupper($iso))) continue;
            foreach ($names as $name) $add($country, $name);
        }

        // Territories without subdivisions: one state named after the country, only when it has none.
        foreach ($data['single_state_territories'] ?? [] as $iso) {
            $country = $countries->get(strtoupper($iso));
            if ($country && empty($existing[(string) $country->id])) $add($country, trim((string) $country->name));
        }

        DB::transaction(function () use ($rows) {
            foreach (array_chunk($rows, 500) as $chunk) DB::table('master_states')->insert($chunk);
        });
    }

    /** Data only: the added states may already be used by addresses, so nothing is removed. */
    public function down(): void
    {
    }
};
