import * as THREE from 'three';
import type { Input } from '../physics/input.ts';
import { findHumanoidRig, LimbIK } from './rig.ts';

export interface AvatarFrame {
	head: Input[ 'head' ];
	headQuaternion: THREE.Quaternion;
	hands: readonly { position: THREE.Vector3; quaternion: THREE.Quaternion; visible: boolean }[];
	velocity: THREE.Vector3;
	feetY: number;
	grounded: boolean;
	seated: boolean;
	visible: boolean;
}

export function disposeModel( scene: THREE.Object3D ) {

	const resources = new Set<{ dispose(): void }>();
	scene.traverse( ( node ) => {

		if ( ! ( node instanceof THREE.Mesh ) ) return;
		resources.add( node.geometry );
		if ( node instanceof THREE.SkinnedMesh ) resources.add( node.skeleton );
		for ( const material of Array.isArray( node.material ) ? node.material : [ node.material ] ) {

			resources.add( material );
			for ( const value of Object.values( material ) ) if ( value instanceof THREE.Texture ) resources.add( value );

		}

	} );
	for ( const resource of resources ) {

		if ( resource instanceof THREE.Texture && typeof ImageBitmap !== 'undefined' && resource.image instanceof ImageBitmap ) resource.image.close();
		resource.dispose();

	}
	scene.removeFromParent();

}

export class AvatarModel {

	readonly group = new THREE.Group();
	readonly rig;
	private rest;
	private arms;
	private legs;
	private eyes = new THREE.Vector3();
	private feet: THREE.Vector3[];
	private wristRest: THREE.Quaternion[];
	private headRest = new THREE.Quaternion();
	private v = new THREE.Vector3();
	private target = new THREE.Vector3();
	private pole = new THREE.Vector3();
	private q = new THREE.Quaternion();
	private parentQ = new THREE.Quaternion();
	private headQ = new THREE.Quaternion();
	private footRest: THREE.Quaternion[];
	private phase = 0;
	private speed = 0;
	private bodyYaw: number | null = null;

	constructor( readonly model: THREE.Group, eyeHeight: number ) {

		this.group.name = 'player-avatar';
		this.rig = findHumanoidRig( model );
		this.group.add( model );
		model.updateMatrixWorld( true );
		const bounds = new THREE.Box3().setFromObject( model );
		const height = bounds.max.y - bounds.min.y;
		this.rig.head.getWorldPosition( this.eyes );
		this.eyes.y += height * 0.06;
		this.eyes.z += height * 0.025; // glTF humanoids face +Z
		const measuredEyeHeight = this.eyes.y - bounds.min.y;
		if ( ! Number.isFinite( height + measuredEyeHeight ) || height < 1e-5 || measuredEyeHeight < height * 0.4 ) {

			throw new Error( 'Модель должна стоять вертикально, головой вверх (+Y), в исходной A- или T-позе.' );

		}
		const scale = eyeHeight / measuredEyeHeight;
		this.group.scale.setScalar( scale );
		this.eyes.multiplyScalar( scale );
		this.group.updateMatrixWorld( true );
		const r = this.rig;
		this.arms = [ new LimbIK( r.leftArm, r.leftForeArm, r.leftHand ), new LimbIK( r.rightArm, r.rightForeArm, r.rightHand ) ];
		this.legs = [ new LimbIK( r.leftUpLeg, r.leftLeg, r.leftFoot ), new LimbIK( r.rightUpLeg, r.rightLeg, r.rightFoot ) ];
		this.feet = this.legs.map( ( leg ) => leg.tip.getWorldPosition( new THREE.Vector3() ) );
		for ( const foot of this.feet ) foot.y -= bounds.min.y * scale;
		this.footRest = this.legs.map( ( leg ) => leg.tip.getWorldQuaternion( new THREE.Quaternion() ) );
		this.wristRest = this.arms.map( ( arm ) => {

			// Align the bind-pose fingers with the controller's -Z ray, independently of bone roll.
			const finger = arm.tip.children.find( ( child ) => child instanceof THREE.Bone && /middle/i.test( child.name ) );
			arm.tip.getWorldPosition( this.target );
			if ( finger ) finger.getWorldPosition( this.v ).sub( this.target );
			else this.v.copy( this.target ).sub( arm.lower.getWorldPosition( new THREE.Vector3() ) );
			if ( this.v.lengthSq() < 1e-10 ) this.v.set( 0, 0, - 1 );
			return new THREE.Quaternion().setFromUnitVectors( this.v.normalize(), new THREE.Vector3( 0, 0, - 1 ) )
				.multiply( arm.tip.getWorldQuaternion( new THREE.Quaternion() ) );

		} );
		r.head.getWorldQuaternion( this.headRest );
		this.rest = Object.values( r ).map( ( bone ) => ( { bone, quaternion: bone.quaternion.clone() } ) );
		for ( const limb of [ ...this.arms, ...this.legs ] ) {

			if ( limb.upper.getWorldPosition( this.v ).distanceTo( limb.lower.getWorldPosition( this.target ) ) < eyeHeight * 0.01 ||
				limb.lower.getWorldPosition( this.v ).distanceTo( limb.tip.getWorldPosition( this.target ) ) < eyeHeight * 0.01 ) {

				throw new Error( 'Слишком короткие сегменты рук или ног: проверьте скелет модели.' );

			}

		}
		// The local player's head must not enclose either desktop or XR cameras.
		r.head.scale.multiplyScalar( 0.001 );
		model.traverse( ( node ) => {

			// Imported bounds describe the bind pose, not the IK pose.
			if ( node instanceof THREE.SkinnedMesh ) node.frustumCulled = false;

		} );

	}

	private orient( bone: THREE.Bone, world: THREE.Quaternion ) {

		bone.parent!.getWorldQuaternion( this.parentQ ).invert();
		bone.quaternion.copy( this.parentQ ).multiply( world );
		bone.updateWorldMatrix( false, true );

	}

	update( dt: number, frame: AvatarFrame ) {

		this.group.visible = frame.visible;
		if ( ! frame.visible ) { this.bodyYaw = null; return; }
		dt = THREE.MathUtils.clamp( dt, 0, 0.1 );
		const { head, velocity } = frame;
		if ( this.bodyYaw === null ) this.bodyYaw = head.yaw;
		const angle = Math.atan2( Math.sin( head.yaw - this.bodyYaw ), Math.cos( head.yaw - this.bodyYaw ) );
		this.bodyYaw += angle * ( 1 - Math.exp( - dt * 10 ) );
		this.group.rotation.y = this.bodyYaw + Math.PI;
		this.group.position.copy( head.pos ).sub( this.v.copy( this.eyes ).applyQuaternion( this.group.quaternion ) );
		for ( const pose of this.rest ) pose.bone.quaternion.copy( pose.quaternion );
		this.group.updateMatrixWorld( true );
		this.headQ.setFromAxisAngle( THREE.Object3D.DEFAULT_UP, Math.PI ).multiply( this.headRest ).premultiply( frame.headQuaternion );
		this.orient( this.rig.head, this.headQ );

		this.speed += ( Math.min( 7, Math.hypot( velocity.x, velocity.z ) ) - this.speed ) * ( 1 - Math.exp( - dt * 12 ) );
		if ( frame.grounded ) this.phase = ( this.phase + dt * this.speed * 4 ) % ( Math.PI * 2 );
		for ( let i = 0; i < 2; i ++ ) {

			const leg = this.legs[ i ];
			this.target.copy( this.feet[ i ] ).applyQuaternion( this.group.quaternion ).add( this.group.position );
			if ( frame.seated ) {

				this.target.add( this.v.set( 0, 0.35, 0.4 ).applyQuaternion( this.group.quaternion ) );

			} else if ( frame.grounded ) {

				const step = Math.sin( this.phase + i * Math.PI );
				this.target.y = frame.feetY + this.feet[ i ].y + Math.max( 0, step ) * Math.min( 0.13, this.speed * 0.035 );
				if ( this.speed > 0.01 ) this.target.addScaledVector( this.v.set( velocity.x, 0, velocity.z ).normalize(), step * Math.min( 0.28, this.speed * 0.07 ) );

			} else {

				// Tuck on ascent, trail on descent; feet follow the body in flight.
				this.target.add( this.v.set( 0, velocity.y > 0 ? 0.22 : 0.08, - 0.15 ).applyQuaternion( this.group.quaternion ) );

			}
			this.pole.set( 0, 0, 1 ).applyQuaternion( this.group.quaternion );
			leg.solve( this.target, this.pole );
			this.q.copy( this.group.quaternion ).multiply( this.footRest[ i ] );
			this.orient( leg.tip, this.q );

			const arm = this.arms[ i ], hand = frame.hands[ i ];
			this.pole.set( i === 0 ? 1 : - 1, - 1, - 0.4 ).applyQuaternion( this.group.quaternion );
			if ( hand.visible ) this.target.copy( hand.position );
			else {

				arm.upper.getWorldPosition( this.target );
				this.target.add( this.v.set( 0, - 0.5, 0.1 ).applyQuaternion( this.group.quaternion ) );

			}
			arm.solve( this.target, this.pole );
			if ( hand.visible ) {

				this.q.copy( hand.quaternion ).multiply( this.wristRest[ i ] );
				this.orient( arm.tip, this.q );

			}

		}

	}

	dispose() {

		disposeModel( this.model );
		this.group.removeFromParent();

	}

}
