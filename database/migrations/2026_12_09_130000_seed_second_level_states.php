<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Masters › States, part 2 — brings the State list to the full world set (~5,200):
 * ISO 3166-2 second-level subdivisions (UK councils, Italian / Spanish provinces,
 * French departments, Czech districts…) plus the first-level regions that were
 * missing for Russia, Algeria (2019 wilayas), Ethiopia (2023 regions) and Iceland.
 * Data: database/data/world_states_level2.json (30 countries, 1,438 states).
 *
 * Checked before it was written: spelling variants of states already in the list
 * (Hessen / Hesse, Tamanghasset / Tamanrasset…) and places that are their own country
 * in master_countries (Hong Kong, Puerto Rico, Guadeloupe…) are left out.
 *
 * Same safety rules as 2026_12_09_120000: countries matched by ISO code, never by id;
 * a name already present for that country (any case) is skipped; nothing existing is
 * updated or deleted; running it again adds nothing.
 */
return new class extends Migration
{
    public function up(): void
    {
        $file = database_path('data/world_states_level2.json');
        if (!is_file($file)) return;
        $data = json_decode(file_get_contents($file), true);

        $countries = DB::table('master_countries')
            ->whereNull('client_id')->whereNull('branch_id')
            ->get(['id', 'iso_code'])
            ->keyBy(fn ($c) => strtoupper(trim((string) $c->iso_code)));

        $existing = [];
        foreach (DB::table('master_states')->get(['country_id', 'name']) as $s) {
            $existing[(string) $s->country_id][mb_strtolower(trim((string) $s->name))] = true;
        }

        $createdBy = DB::table('users')->where('user_type', 'super_admin')->orderBy('id')->value('id');
        $now = now();
        $rows = [];
        foreach ($data['states'] ?? [] as $iso => $names) {
            if (!$country = $countries->get(strtoupper($iso))) continue;
            $cid = (string) $country->id;
            foreach ($names as $name) {
                $name = trim((string) $name);
                $key = mb_strtolower($name);
                if ($key === '' || isset($existing[$cid][$key])) continue;
                $existing[$cid][$key] = true;
                $rows[] = [
                    'client_id' => null, 'branch_id' => null, 'country_id' => $cid, 'name' => $name,
                    'status' => 'Active', 'created_by' => $createdBy, 'created_at' => $now, 'updated_at' => $now,
                ];
            }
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
