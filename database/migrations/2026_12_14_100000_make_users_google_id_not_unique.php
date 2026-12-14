<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/*
| One Google account can sign in to several user accounts (the same email in more than
| one client / branch: AuthController::googleLogin() asks which one). Each of them stores
| the Google account id (google_id) on its first Google sign-in, so with a UNIQUE index
| only the first account could: the others failed with a server error (duplicate key)
| on every Google sign-in. Nothing looks users up by google_id, so it keeps a plain index.
*/
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->dropUnique(['google_id']);
            $table->index('google_id');
        });
    }

    public function down(): void
    {
        // Fails while two users share a google_id; clear the extra ones first.
        Schema::table('users', function (Blueprint $table) {
            $table->dropIndex(['google_id']);
            $table->unique('google_id');
        });
    }
};
