<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/*
| New table for the T&C master's Document Categories, seeded with the prototype's 29 entries.
| The T&C category endpoints read this table; clm_tnc_categories is left in place untouched.
| Global rows: client and branch are NULL. No foreign keys (project rule).
*/
return new class extends Migration
{
    /** [short code, name] in prototype order; the code is DC-001 onward. */
    private array $categories = [
        ['IPI', 'International Proforma Invoice'],
        ['DPI', 'Domestic Proforma Invoice'],
        ['IPO-MG', 'International Material/Goods PO'],
        ['IPO-SS', 'International Soft Service PO'],
        ['IPO-FT', 'International FFD/Transporter PO'],
        ['IPO-TS', 'International Trackable Service PO'],
        ['IPO-CS', 'International Consumable Service PO'],
        ['IPO-PS', 'International Professional Service PO'],
        ['IPO-US', 'International Utility Service PO'],
        ['IPO-FS', 'International Facility Service PO'],
        ['IPO-MS', 'International Maintenance Service PO'],
        ['IPO-OS', 'International Outsourcing Service PO'],
        ['DPO-MG', 'Domestic Material/Goods PO'],
        ['DPO-SS', 'Domestic Soft Service PO'],
        ['DPO-FT', 'Domestic FFD/Transporter PO'],
        ['DPO-TS', 'Domestic Trackable Service PO'],
        ['DPO-CS', 'Domestic Consumable Service PO'],
        ['DPO-PS', 'Domestic Professional Service PO'],
        ['DPO-US', 'Domestic Utility Service PO'],
        ['DPO-FS', 'Domestic Facility Service PO'],
        ['DPO-MS', 'Domestic Maintenance Service PO'],
        ['DPO-OS', 'Domestic Outsourcing Service PO'],
        ['IDN', 'International Debit Note'],
        ['ICN', 'International Credit Note'],
        ['DDN', 'Domestic Debit Note'],
        ['DCN', 'Domestic Credit Note'],
        ['EXP-LUT', 'Export Invoice (LUT)'],
        ['EXP-CI', 'Export Commercial Invoice (Foreign Currency)'],
        ['EXP-TI', 'Export Tax Invoice (INR Only)'],
    ];

    public function up(): void
    {
        if (!Schema::hasTable('clm_document_categories')) {
            Schema::create('clm_document_categories', function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('client_id')->nullable();
                $table->unsignedBigInteger('branch_id')->nullable();
                $table->string('code', 32);
                $table->string('short_code', 32);
                $table->string('name', 255);
                $table->string('status', 16)->default('active');
                $table->unsignedBigInteger('created_by')->nullable();
                $table->unsignedBigInteger('updated_by')->nullable();
                $table->timestamps();

                $table->unique(['client_id', 'branch_id', 'code']);
                $table->index(['client_id', 'branch_id', 'status', 'id']);
            });
        }

        // Seed only an empty table: the unique index does not stop repeated NULL-client rows.
        if (DB::table('clm_document_categories')->exists()) return;

        $now = now();
        $rows = [];
        foreach ($this->categories as $i => [$short, $name]) {
            $rows[] = [
                'client_id'  => null,
                'branch_id'  => null,
                'code'       => sprintf('DC-%03d', $i + 1),
                'short_code' => $short,
                'name'       => $name,
                'status'     => 'active',
                'created_at' => $now,
                'updated_at' => $now,
            ];
        }
        DB::table('clm_document_categories')->insert($rows);
    }

    public function down(): void
    {
        Schema::dropIfExists('clm_document_categories');
    }
};
