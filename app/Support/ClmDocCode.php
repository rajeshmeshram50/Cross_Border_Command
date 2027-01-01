<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class ClmDocCode
{
    public static function allocate(string $prefix, string $modelClass, int $clientId, ?int $branchId, int $count = 1): array
    {
        $branchKey = (int) ($branchId ?? 0);

        // Numbered across the whole client: a client admin lists every branch's rows, so a code
        // reused in another branch shows up as a duplicate there. The per-branch unique index still holds.
        $q = $modelClass::query()->where('client_id', $clientId);

        $maxRow = 0;
        $taken  = [];
        foreach ($q->pluck('code') as $c) {
            $c = (string) $c;
            $taken[$c] = true;
            if (preg_match('/^' . preg_quote($prefix, '/') . '-(\d+)$/', $c, $m) && (int) $m[1] > $maxRow) {
                $maxRow = (int) $m[1];
            }
        }

        $n = $maxRow;

        $hasCounter = \App\Support\TableColumns::tableExists('clm_doc_code_counters');
        if ($hasCounter) {
            $row = DB::table('clm_doc_code_counters')
                ->where(['client_id' => $clientId, 'branch_key' => $branchKey, 'prefix' => $prefix])
                ->lockForUpdate()
                ->first();

            if (!$row) {
                DB::table('clm_doc_code_counters')->insert([
                    'client_id'  => $clientId,
                    'branch_key' => $branchKey,
                    'prefix'     => $prefix,
                    'last_n'     => $maxRow,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
                $n = $maxRow;
            } else {
                $n = max((int) $row->last_n, $maxRow);
            }
            $n = max($n, (int) DB::table('clm_doc_code_counters')
                ->where(['client_id' => $clientId, 'prefix' => $prefix])->max('last_n'));
        }

        $codes = [];
        for ($i = 0; $i < max(1, $count); $i++) {
            do {
                $n++;
                $code = sprintf('%s-%03d', $prefix, $n);
            } while (isset($taken[$code]));
            $taken[$code] = true;
            $codes[] = $code;
        }

        if ($hasCounter) {
            DB::table('clm_doc_code_counters')
                ->where(['client_id' => $clientId, 'branch_key' => $branchKey, 'prefix' => $prefix])
                ->update(['last_n' => $n, 'updated_at' => now()]);
        }

        return $codes;
    }

    public static function next(string $prefix, string $modelClass, int $clientId, ?int $branchId): string
    {
        return self::allocate($prefix, $modelClass, $clientId, $branchId, 1)[0];
    }

    public static function preview(string $prefix, string $modelClass, int $clientId, ?int $branchId): string
    {
        if (DB::transactionLevel() === 0) {
            $codes = $modelClass::query()->where('client_id', $clientId);
            $counter = DB::table('clm_doc_code_counters')
                ->where(['client_id' => $clientId, 'prefix' => $prefix])
                ->select([DB::raw("'n' AS k"), DB::raw('NULL AS code'), 'last_n']);
            try {
                $rows = $codes->toBase()->select([DB::raw("'c' AS k"), 'code', DB::raw('NULL AS last_n')])->unionAll($counter)->get();
            } catch (\Illuminate\Database\QueryException $e) {
                $rows = null;
            }
            if ($rows !== null) {
                $n = 0;
                $taken = [];
                $last = null;
                foreach ($rows as $r) {
                    if ($r->k === 'n') {
                        $last = max((int) $last, (int) $r->last_n);
                        continue;
                    }
                    $c = (string) $r->code;
                    $taken[$c] = true;
                    if (preg_match('/^' . preg_quote($prefix, '/') . '-(\d+)$/', $c, $m) && (int) $m[1] > $n) {
                        $n = (int) $m[1];
                    }
                }
                $n = max($n, (int) $last);

                do {
                    $n++;
                    $code = sprintf('%s-%03d', $prefix, $n);
                } while (isset($taken[$code]));

                return $code;
            }
        }

        $q = $modelClass::query()->where('client_id', $clientId);

        $n = 0;
        $taken = [];
        foreach ($q->pluck('code') as $c) {
            $c = (string) $c;
            $taken[$c] = true;
            if (preg_match('/^' . preg_quote($prefix, '/') . '-(\d+)$/', $c, $m) && (int) $m[1] > $n) {
                $n = (int) $m[1];
            }
        }

        if (\App\Support\TableColumns::tableExists('clm_doc_code_counters')) {
            $last = DB::table('clm_doc_code_counters')
                ->where(['client_id' => $clientId, 'prefix' => $prefix])
                ->max('last_n');
            $n = max($n, (int) $last);
        }

        do {
            $n++;
            $code = sprintf('%s-%03d', $prefix, $n);
        } while (isset($taken[$code]));

        return $code;
    }
}
