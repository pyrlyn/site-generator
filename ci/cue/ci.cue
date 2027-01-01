package ci

import (
	"github.com/pyrlyn/ci/pipeline"
	shared "github.com/pyrlyn/ci/steps"
)

// The Node.js version that the website workflow of pyrlyn/ci builds the project sites with.
_node: "22"

// Order: the checks of the generated files, then the tests. A failed job stops the rest.
// A pull request starts CI once, when it is opened or marked ready for review; drafts and later
// pushes start nothing. Comment `/ci` or `run ci` on the pull request to run it for the last commit
// (ci-command.yml). GitHub does not count such a run on the pull request, so `manual-result` copies
// its result to the commit.
workflows: ci: {
	name: "CI"
	on: {
		push: branches:      ["main"]
		pull_request: types: pipeline.#PullRequestTypes
		workflow_dispatch: null
	}
	permissions: contents: "read"

	// A push gets its own group, so every commit on main that can be tagged has a result.
	concurrency: pipeline.#Concurrency & {#push: "sha", "cancel-in-progress": "${{ github.event_name != 'push' }}"}
	jobs: {
		workflows: pipeline.#Generated & {#stopRun: true}
		highlighter: {
			name:              "Highlighter bundle matches its source"
			if:                pipeline.#NotDraft
			"runs-on":         "ubuntu-latest"
			"timeout-minutes": 10
			permissions:       pipeline.#StopPermissions
			steps: [{
				uses: shared.#Actions.checkout.ref
				with: "persist-credentials": false
			}, {
				uses: shared.#Actions.setupNode.ref
				with: "node-version": _node
			}, {
				run: "npm ci --prefix tools/highlighter --ignore-scripts"
			}, {
				run: "node tools/highlighter/rebuild.mjs --check"
			}, pipeline.#StopRun]
		}
		test: {
			needs:             ["workflows", "highlighter"]
			"runs-on":         "ubuntu-latest"
			"timeout-minutes": 15
			steps: [{
				uses: shared.#Actions.checkout.ref
				with: "persist-credentials": false
			}, {
				uses: shared.#Actions.setupNode.ref
				with: "node-version": _node
			}, {
				run: "node --test"
			}]
		}
		"manual-result": pipeline.#ManualResult & {needs: ["workflows", "highlighter", "test"]}
	}
}
