// Asynchronous GPU measurements: never wait for a query (that would stall rendering).
interface TimerExtension {
	TIME_ELAPSED_EXT: number;
	GPU_DISJOINT_EXT: number;
}

export class GpuTiming {

	private ext: TimerExtension | null;
	private pending: WebGLQuery[] = [];
	private active: WebGLQuery | null = null;

	private gl: WebGL2RenderingContext;

	constructor( gl: WebGLRenderingContext | WebGL2RenderingContext ) {

		this.gl = gl as WebGL2RenderingContext;
		this.ext = 'createQuery' in gl ? gl.getExtension( 'EXT_disjoint_timer_query_webgl2' ) : null;

	}

	get supported() { return this.ext !== null; }

	begin(): number[] {

		const gl = this.gl, ext = this.ext;
		if ( ! ext || gl.isContextLost() ) return [];
		const samples: number[] = [];
		const disjoint = gl.getParameter( ext.GPU_DISJOINT_EXT );
		while ( this.pending.length ) {

			const query = this.pending[ 0 ]!;
			if ( ! disjoint && ! gl.getQueryParameter( query, gl.QUERY_RESULT_AVAILABLE ) ) break;
			if ( ! disjoint ) samples.push( gl.getQueryParameter( query, gl.QUERY_RESULT ) / 1e6 );
			gl.deleteQuery( query );
			this.pending.shift();

		}
		// Bound the queue if the GPU is busy; never force a synchronous readback.
		if ( this.pending.length < 4 && ! gl.getQuery( ext.TIME_ELAPSED_EXT, gl.CURRENT_QUERY ) ) {

			this.active = gl.createQuery();
			if ( this.active ) gl.beginQuery( ext.TIME_ELAPSED_EXT, this.active );

		}
		return samples;

	}

	end() {

		if ( ! this.active || ! this.ext ) return;
		this.gl.endQuery( this.ext.TIME_ELAPSED_EXT );
		this.pending.push( this.active );
		this.active = null;

	}

	clear() {

		this.end();
		for ( const query of this.pending ) this.gl.deleteQuery( query );
		this.pending = [];

	}

}
