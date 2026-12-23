<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/*
| One code per contract within a client + branch (client-level rows: within the client).
| The code was count()+1, so dev already has the same code twice in a branch (client 17
| branch 54: CTC-026 … CTC-029; client 10 branch 27: CTC-002). In each such group the
| earliest contract keeps its code; later copies get the next free number of that branch,
| logged. Soft-deleted rows count too: a code is never given out again.
*/
return new class extends Migration
{
    public $withinTransaction = false;

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;
        DB::statement("set lock_timeout = '10s'");

        DB::transaction(function () {
            $dups = DB::select("
                select id, client_id, branch_id, code from (
                  select id, client_id, branch_id, code,
                         row_number() over (partition by client_id, coalesce(branch_id, 0), code order by id) rn
                  from ctc_contracts) d
                where rn > 1 order by id");
            foreach ($dups as $d) {
                $max = (int) DB::table('ctc_contracts')->where('client_id', $d->client_id)
                    ->when($d->branch_id, fn ($q) => $q->where('branch_id', $d->branch_id), fn ($q) => $q->whereNull('branch_id'))
                    ->where('code', '~', '^CTC-[0-9]+$')
                    ->max(DB::raw("cast(substring(code from 5) as integer)"));
                $code = sprintf('CTC-%03d', $max + 1);
                DB::table('ctc_contracts')->where('id', $d->id)->update(['code' => $code]);
                Log::warning("CTC: contract {$d->id} had duplicate code {$d->code}; renumbered to {$code}");
            }
        });

        DB::statement('create unique index if not exists ctc_code_branch_uq on ctc_contracts (client_id, branch_id, code) where branch_id is not null');
        DB::statement('create unique index if not exists ctc_code_client_uq on ctc_contracts (client_id, code) where branch_id is null');
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        DB::statement('drop index if exists ctc_code_branch_uq');
        DB::statement('drop index if exists ctc_code_client_uq');
    }
};
