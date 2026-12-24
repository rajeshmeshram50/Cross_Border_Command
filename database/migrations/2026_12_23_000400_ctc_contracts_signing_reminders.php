<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/* Every signing reminder of a CTC agreement (who sent it, which signers, reminder number, when) for its timeline. */
return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasColumn('ctc_contracts', 'signing_reminders')) {
            Schema::table('ctc_contracts', function (Blueprint $t) {
                $t->json('signing_reminders')->nullable();
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('ctc_contracts', 'signing_reminders')) {
            Schema::table('ctc_contracts', function (Blueprint $t) {
                $t->dropColumn('signing_reminders');
            });
        }
    }
};
