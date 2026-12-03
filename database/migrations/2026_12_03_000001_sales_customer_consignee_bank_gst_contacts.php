<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Sales › Customer / Consignee (Figma rebuild):
 *  - consignees get a GST number (domestic only) like customers
 *  - consignee contacts get a state code like customer contacts
 *  - every contact (customer + consignee) can carry a business card
 *  - Bank Details for customers and consignees
 *  - GST Scrutiny for consignees (same shape as customer_gst_scrutiny)
 * Additive only — nothing existing is dropped or renamed.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('consignees', function (Blueprint $table) {
            if (!Schema::hasColumn('consignees', 'gst_applicable')) {
                $table->string('gst_applicable', 8)->nullable()->after('risk_level');
            }
            if (!Schema::hasColumn('consignees', 'gst_number')) {
                $table->string('gst_number', 16)->nullable()->after('gst_applicable');
                $table->index('gst_number');
            }
        });

        Schema::table('consignee_addresses', function (Blueprint $table) {
            if (!Schema::hasColumn('consignee_addresses', 'state_code')) {
                $table->string('state_code', 32)->nullable()->after('state');
            }
        });

        foreach (['customer_addresses', 'consignee_addresses'] as $t) {
            Schema::table($t, function (Blueprint $table) use ($t) {
                if (!Schema::hasColumn($t, 'business_card_path')) {
                    $table->string('business_card_path', 500)->nullable()->after('cp_whatsapp');
                    $table->string('business_card_name', 255)->nullable()->after('business_card_path');
                }
            });
        }

        foreach (['customer' => 'customers', 'consignee' => 'consignees'] as $party => $parent) {
            $name = "{$party}_bank_accounts";
            if (Schema::hasTable($name)) continue;
            Schema::create($name, function (Blueprint $table) use ($party, $parent) {
                $table->id();
                $table->foreignId("{$party}_id")->constrained($parent)->cascadeOnDelete();
                $table->string('bank_name', 150);
                $table->string('branch_name', 150);
                $table->string('account_holder_name', 150)->nullable();
                $table->string('account_number', 40);
                $table->string('ifsc_code', 16)->nullable();
                $table->string('swift_code', 16)->nullable();
                $table->string('bank_address', 500)->nullable();
                $table->string('proof_path', 500)->nullable();
                $table->string('proof_name', 255)->nullable();
                $table->string('status', 16)->default('Active');
                $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
                $table->timestamps();
                $table->softDeletes();
                $table->index("{$party}_id");
            });
        }

        if (!Schema::hasTable('consignee_gst_scrutiny')) {
            Schema::create('consignee_gst_scrutiny', function (Blueprint $table) {
                $table->id();
                $table->foreignId('consignee_id')->constrained('consignees')->cascadeOnDelete();
                $table->string('gst_number', 16);
                $table->string('status', 16)->default('Active');
                $table->date('last_filing_date')->nullable();
                $table->string('prev_non_gst_2a_invoice', 255)->nullable();
                $table->text('red_flags')->nullable();
                $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
                $table->timestamps();
                $table->softDeletes();
                $table->index('consignee_id');
                $table->index('gst_number');
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('consignee_gst_scrutiny');
        Schema::dropIfExists('consignee_bank_accounts');
        Schema::dropIfExists('customer_bank_accounts');

        foreach (['customer_addresses', 'consignee_addresses'] as $t) {
            Schema::table($t, function (Blueprint $table) use ($t) {
                if (Schema::hasColumn($t, 'business_card_path')) {
                    $table->dropColumn(['business_card_path', 'business_card_name']);
                }
            });
        }

        Schema::table('consignee_addresses', function (Blueprint $table) {
            if (Schema::hasColumn('consignee_addresses', 'state_code')) $table->dropColumn('state_code');
        });

        Schema::table('consignees', function (Blueprint $table) {
            if (Schema::hasColumn('consignees', 'gst_number')) {
                $table->dropIndex(['gst_number']);
                $table->dropColumn('gst_number');
            }
            if (Schema::hasColumn('consignees', 'gst_applicable')) $table->dropColumn('gst_applicable');
        });
    }
};
