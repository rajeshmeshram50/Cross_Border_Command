<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/*
| CLM-20: the CHECK constraints added as NOT VALID on the Segment, Authority and QC masters are
| validated against the existing rows. This fails if any row breaks a rule; fix those rows,
| then run it again.
*/
return new class extends Migration
{
    public $withinTransaction = false;

    private array $constraints = [
        'clm_segments' => ['clm_seg_reg_chk', 'clm_seg_bc_chk', 'clm_seg_status_chk'],
        'clm_authorities' => ['clm_auth_status_chk'],
        'clm_qc_documents' => ['clm_qc_type_chk', 'clm_qc_status_chk'],
    ];

    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql') return;

        DB::statement("set lock_timeout = '10s'");
        foreach ($this->constraints as $table => $names) {
            foreach ($names as $name) {
                $pending = DB::selectOne("select 1 from pg_constraint where conname = ? and not convalidated", [$name]);
                if ($pending) {
                    DB::statement("alter table {$table} validate constraint {$name}");
                }
            }
        }
        DB::statement('reset lock_timeout');
    }

    public function down(): void
    {
        // Validation cannot be undone; the constraints stay in force.
    }
};
