<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/*
| Old QC rows sometimes store the authority name in issued_by instead of its id. A name is
| replaced by the id of the one authority with that name in the same client and branch (or the
| client-level one). Names that match nothing, or match more than one authority, are left as they
| are and logged, so no row is guessed at. No row is deleted.
*/
return new class extends Migration
{
    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        $rows = DB::table('clm_qc_documents')
            ->whereNotNull('issued_by')
            ->whereRaw("issued_by ~ '[^0-9, ]'")
            ->get(['id', 'client_id', 'branch_id', 'issued_by']);

        foreach ($rows as $row) {
            $tokens = array_filter(array_map('trim', explode(',', (string) $row->issued_by)), fn ($t) => $t !== '');
            $ids = [];
            $unresolved = [];
            foreach ($tokens as $tok) {
                if (ctype_digit($tok)) { $ids[] = $tok; continue; }
                $matches = DB::table('clm_authorities')
                    ->where('client_id', $row->client_id)
                    ->where(fn ($w) => $w->whereNull('branch_id')->orWhere('branch_id', $row->branch_id ?? 0))
                    ->whereRaw('LOWER(TRIM(name)) = ?', [mb_strtolower($tok)])
                    ->pluck('id');
                if ($matches->count() === 1) { $ids[] = (string) $matches->first(); }
                else { $unresolved[] = $tok; }
            }
            if ($unresolved) {
                Log::warning("CLM QC {$row->id}: issued_by names not converted: " . implode(', ', $unresolved));
                continue;
            }
            $new = implode(', ', array_values(array_unique($ids)));
            if ($new !== $row->issued_by) {
                DB::table('clm_qc_documents')->where('id', $row->id)->update(['issued_by' => $new]);
            }
        }
    }

    public function down(): void
    {
        // The names are not kept, so the change cannot be reversed automatically.
    }
};
