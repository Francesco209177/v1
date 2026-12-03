// Maven Central limita le richieste (errore 429), soprattutto dai server di GitHub Actions:
// prima di lui si prova la sua copia ospitata da Google, che contiene gli stessi file.
pluginManagement {
    repositories {
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
        maven("https://maven-central.storage-download.googleapis.com/maven2/") { name = "CopiaDiMavenCentral" }
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        maven("https://maven-central.storage-download.googleapis.com/maven2/") { name = "CopiaDiMavenCentral" }
        mavenCentral()
    }
}

rootProject.name = "conta-bomboniere"
include(":app")
