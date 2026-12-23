<?php

use App\Models\CtcContract;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/*
| Case to Case contracts: what the lists, chat and version history need, without loading
| every contract's document.
| - ctc_contract_versions: the document of each version. The versions JSON copied the whole
|   document into every entry (dev: 862 entries, one contract 52 entries = 3.5 MB in one
|   column) and every list read it. A content is stored only when it changed.
| - ctc_contracts: agreement_type_id (the list shows the type code), notes (general messages
|   to all approvers), and counters the lists read instead of the JSON: current_version,
|   current_round, clar_total, clar_open, note_count, last_message_at, cp_declined.
|   The model keeps them in step on every save (CtcContract::normalise()).
| - approver_emails becomes jsonb with a GIN index: "Agreements To Approve" filtered with a
|   cast of every row; list indexes per branch and per drafter.
| Backfill: contents moved to the new table, clarification ids, approvers with user id /
| designation / department, counters and type id. Quiet saves: updated_at is kept.
*/
return new class extends Migration
{
    public $withinTransaction = false;

    public function up(): void
    {
        if (!Schema::hasTable('ctc_contract_versions')) {
            Schema::create('ctc_contract_versions', function (Blueprint $t) {
                $t->id();
                $t->foreignId('ctc_contract_id')->constrained('ctc_contracts')->cascadeOnDelete();
                $t->unsignedBigInteger('client_id')->index();
                $t->unsignedSmallInteger('v');
                $t->longText('content');
                $t->char('content_hash', 40);
                $t->timestamp('created_at')->nullable();
                $t->unique(['ctc_contract_id', 'v']);
            });
        }

        Schema::table('ctc_contracts', function (Blueprint $t) {
            if (!Schema::hasColumn('ctc_contracts', 'agreement_type_id')) {
                $t->foreignId('agreement_type_id')->nullable()->constrained('clm_agreement_types')->nullOnDelete();
            }
            if (!Schema::hasColumn('ctc_contracts', 'notes'))           $t->json('notes')->nullable();
            if (!Schema::hasColumn('ctc_contracts', 'current_version')) $t->unsignedSmallInteger('current_version')->default(0);
            if (!Schema::hasColumn('ctc_contracts', 'current_round'))   $t->unsignedSmallInteger('current_round')->default(1);
            if (!Schema::hasColumn('ctc_contracts', 'clar_total'))      $t->unsignedSmallInteger('clar_total')->default(0);
            if (!Schema::hasColumn('ctc_contracts', 'clar_open'))       $t->unsignedSmallInteger('clar_open')->default(0);
            if (!Schema::hasColumn('ctc_contracts', 'note_count'))      $t->unsignedSmallInteger('note_count')->default(0);
            if (!Schema::hasColumn('ctc_contracts', 'last_message_at')) $t->timestampTz('last_message_at')->nullable();
            if (!Schema::hasColumn('ctc_contracts', 'cp_declined'))     $t->boolean('cp_declined')->default(false);
        });

        if (DB::getDriverName() === 'pgsql') {
            DB::statement("set lock_timeout = '10s'");
            $type = DB::selectOne("select data_type from information_schema.columns where table_name = 'ctc_contracts' and column_name = 'approver_emails'")->data_type ?? null;
            if ($type === 'json') {
                DB::statement('alter table ctc_contracts alter column approver_emails type jsonb using approver_emails::jsonb');
            }
            DB::statement('create index if not exists ctc_approver_emails_gin on ctc_contracts using gin (approver_emails)');
            DB::statement('create index if not exists ctc_primary_approver on ctc_contracts (client_id, primary_approver_email) where deleted_at is null');
            DB::statement('create index if not exists ctc_client_branch_id on ctc_contracts (client_id, branch_id, id desc) where deleted_at is null');
            DB::statement('create index if not exists ctc_client_creator_id on ctc_contracts (client_id, created_by, id desc) where deleted_at is null');
            DB::statement('reset lock_timeout');
        }

        // Backfill, 20 contracts at a time (rows are large: they still carry the document per version).
        CtcContract::withTrashed()->orderBy('id')->chunkById(20, function ($rows) {
            foreach ($rows as $c) {
                DB::transaction(function () use ($c) {
                    $c->timestamps = false;
                    $c->moveVersionContentOut();
                    $c->approvers = CtcContract::enrichApprovers((int) $c->client_id, array_values($c->approvers ?? []));
                    $c->agreement_type_id = CtcContract::agreementTypeIdFor((int) $c->client_id, $c->branch_id, $c->agreement_type);
                    $c->normalise();
                    $c->saveQuietly();
                    $c->flushVersionContent();
                });
            }
        });

        if (DB::getDriverName() === 'pgsql') DB::statement('analyze ctc_contracts');
    }

    public function down(): void
    {
        // The document of each version is in ctc_contract_versions now; dropping the table would lose it.
        // Columns and indexes are left; remove by hand only after copying the contents back.
    }
};
